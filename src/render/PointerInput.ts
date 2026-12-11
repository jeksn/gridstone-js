import * as THREE from 'three';
import type { PickResult } from './BlockView';
import type { CellPos } from '../logic/types';

export interface PointerHandlers {
  /** The cube and face under the pointer changed, or it left the block. */
  onHover: (hit: PickResult | null) => void;
  /**
   * Apply the current tool to this cube. `first` marks the cube the stroke
   * started on: a drag across the block is one continuous stroke, as it is with
   * a stylus in Picross 3D, so the tool sees the same cube at most once.
   */
  onStroke: (hit: PickResult, first: boolean) => void;
  /** The stroke is over — lifted, cancelled, or ended early by the rules. */
  onStrokeEnd: () => void;
  /** Right click or a long press on touch: the other tool, once. */
  onOther: (hit: PickResult) => void;
  /** May this press carve? False while a modifier or the game state says no. */
  wantsStroke: (event: PointerEvent) => boolean;
  /**
   * A gesture is claiming the drag for carving (true) or handing it back (false).
   * The camera stops turning for the length of a carving gesture.
   */
  onClaimsDrag: (claims: boolean) => void;
}

export interface PointerOptions extends PointerHandlers {
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  /** Resolve a ray to a cube and face. Supplied by whatever owns the block mesh. */
  pick: (raycaster: THREE.Raycaster) => PickResult | null;
}

/** Movement beyond this many CSS pixels turns a press into a drag. */
const DRAG_THRESHOLD_PX = 6;
/** A still press longer than this (on touch or pen) becomes the other tool. */
const LONG_PRESS_MS = 420;
/** Safety net: a press held this long is not treated as a tap on release. */
const CLICK_MAX_MS = 900;

function sameCell(a: CellPos, b: CellPos): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

/**
 * Turns pointer events into grid work.
 *
 * - click / tap a cube           -> one action on that cube
 * - drag (left / one finger)     -> turn the block, wherever the press started
 * - Shift + drag on a cube       -> carve/paint every cube the drag crosses
 * - pen drag on a cube           -> carve/paint every cube the drag crosses
 * - right drag                   -> turn the block, even over the cubes
 * - Space or Alt + drag          -> turn the block, even over the cubes
 * - right click                  -> the other tool, once
 * - long press (touch), release  -> the other tool, once
 * - long press (touch), then drag-> sweep with the current tool
 *
 * The block is the most natural thing to grab, so a bare drag turns it. A click
 * still acts, and Shift (or a pen, which has no camera button) claims the drag
 * for a sweep. On touch, holding still arms a sweep; releasing without moving is
 * the long-press shortcut for the other tool. The camera is therefore never a
 * dead zone, and no swipe intended as a turn can cost a life.
 */
export class PointerInput {
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: THREE.Camera;
  private readonly pick: (raycaster: THREE.Raycaster) => PickResult | null;
  private readonly handlers: PointerHandlers;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  private activePointer: number | null = null;
  private startX = 0;
  private startY = 0;
  private startTime = 0;
  private lastX = 0;
  private lastY = 0;
  private dragging = false;
  /** A long press already acted, so this gesture is spent. */
  private consumed = false;
  private longPressTimer: number | null = null;
  private hovered: PickResult | null = null;

  /** The cube the press landed on, waiting to become a click. */
  private pending: PickResult | null = null;
  /**
   * A touch long press has armed the gesture: dragging now sweeps with the
   * current tool, while releasing without moving uses the other tool. The action
   * waits for that decision so a hold is never also a camera grab.
   */
  private armed: PickResult | null = null;
  /** True while a press-drag stroke is sweeping across the block. */
  private stroking = false;
  private strokeCell: CellPos | null = null;
  /**
   * This gesture has already applied the tool, so its release must not apply it
   * again. Without this a click on a cube acted twice — and since the second
   * press ray hits whatever stood behind the cube just removed, it could cost a
   * life that the player never asked for.
   */
  private acted = false;

  constructor(options: PointerOptions) {
    this.canvas = options.canvas;
    this.camera = options.camera;
    this.pick = options.pick;
    this.handlers = {
      onHover: options.onHover,
      onStroke: options.onStroke,
      onStrokeEnd: options.onStrokeEnd,
      onOther: options.onOther,
      wantsStroke: options.wantsStroke,
      onClaimsDrag: options.onClaimsDrag,
    };

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  /** Cube and face under a viewport point, in CSS pixels. Public for tooling. */
  cellAtClientPoint(clientX: number, clientY: number): PickResult | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.pick(this.raycaster);
  }

  /**
   * Alias of `cellAtClientPoint`, kept because the visual-review script asks for
   * the raw pick.
   */
  hitAtClientPoint(clientX: number, clientY: number): PickResult | null {
    return this.cellAtClientPoint(clientX, clientY);
  }

  private setHovered(hit: PickResult | null): void {
    const prev = this.hovered;
    if (hit === null && prev === null) return;
    if (hit && prev && sameCell(hit.cell, prev.cell) && hit.dir === prev.dir) return;
    this.hovered = hit;
    this.handlers.onHover(hit);
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  /** Start a stroke at the cube the press landed on. */
  private beginStroke(at: PickResult): void {
    this.pending = null;
    this.armed = null;
    this.stroking = true;
    this.acted = true;
    this.strokeCell = at.cell;
    this.handlers.onClaimsDrag(true);
    this.handlers.onStroke(at, true);
  }

  private emitTo(hit: PickResult): void {
    if (this.strokeCell && sameCell(this.strokeCell, hit.cell)) return;
    this.strokeCell = hit.cell;
    this.handlers.onStroke(hit, false);
  }

  /** End the stroke. Called on release, cancellation, and by the rules. */
  endStroke(): void {
    this.pending = null;
    if (!this.stroking) return;
    this.stroking = false;
    this.strokeCell = null;
    this.handlers.onStrokeEnd();
    this.handlers.onClaimsDrag(false);
  }

  private onPointerDown = (event: PointerEvent): void => {
    // A second finger means pinch/zoom, never a tap.
    if (this.activePointer !== null) {
      this.clearLongPress();
      this.dragging = true;
      this.consumed = true;
      this.armed = null;
      this.endStroke();
      return;
    }

    this.activePointer = event.pointerId;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.lastX = event.clientX;
    this.lastY = event.clientY;
    this.startTime = performance.now();
    this.dragging = false;
    this.consumed = false;
    this.acted = false;
    this.pending = null;
    this.armed = null;

    const hit = event.button === 0 ? this.cellAtClientPoint(event.clientX, event.clientY) : null;
    const carves = hit !== null && this.handlers.wantsStroke(event);

    if (carves && (event.shiftKey || event.pointerType === 'pen')) {
      // Shift, and a pen (which has no right button), claim the drag for a sweep.
      // Everything else waits to see whether the press becomes a click or a grab.
      this.beginStroke(hit);
    } else if (carves) {
      this.pending = hit;

      // Touch cannot tell a click from a grab until it moves, and cannot hold a
      // modifier. A long press arms a sweep; the release decides between the
      // other tool and the current one.
      if (event.pointerType !== 'mouse') {
        this.longPressTimer = window.setTimeout(() => {
          this.longPressTimer = null;
          if (this.activePointer === null) return;
          // Belt and braces: a press that drifted is a camera drag or a stroke.
          const drift = Math.hypot(this.lastX - this.startX, this.lastY - this.startY);
          if (this.dragging || this.stroking || drift > DRAG_THRESHOLD_PX) {
            this.dragging = true;
            return;
          }
          const target = this.cellAtClientPoint(this.lastX, this.lastY) ?? this.pending;
          this.pending = null;
          if (!target) return;
          this.armed = target;
        }, LONG_PRESS_MS);
      }
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    this.lastX = event.clientX;
    this.lastY = event.clientY;

    if (this.activePointer === event.pointerId && !this.dragging) {
      const dx = event.clientX - this.startX;
      const dy = event.clientY - this.startY;
      if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
        this.dragging = true;
        this.clearLongPress();
        if (this.armed) {
          // A long press was waiting for exactly this: sweep from the cube it
          // armed on, so the first cube is never skipped.
          const first = this.armed;
          this.armed = null;
          this.beginStroke(first);
        } else if (this.pending) {
          // The press was on a cube, but a bare drag is a camera grab. Drop the
          // click so releasing at the end of the turn cannot also use the tool.
          this.pending = null;
          this.setHovered(null);
        } else if (!this.stroking) {
          // The pointer is now a camera control, so stop promising a target.
          this.setHovered(null);
        }
      }
    }

    if (this.stroking) {
      const hit = this.cellAtClientPoint(event.clientX, event.clientY);
      if (hit) this.emitTo(hit);
      return;
    }

    if (!this.dragging) {
      this.setHovered(this.cellAtClientPoint(event.clientX, event.clientY));
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.activePointer !== event.pointerId) return;

    const wasDragging = this.dragging;
    const wasConsumed = this.consumed;
    const wasStroking = this.stroking;
    const wasArmed = this.armed;
    this.activePointer = null;
    this.dragging = false;
    this.consumed = false;
    this.armed = null;
    this.clearLongPress();

    if (wasStroking) {
      this.endStroke();
      return;
    }

    if (wasArmed) {
      // A long press released without a drag: the secondary tool. If the finger
      // did drag, the move already turned it into a stroke above.
      this.pending = null;
      if (!wasDragging) this.handlers.onOther(wasArmed);
      return;
    }

    const wasTap =
      !wasDragging && !wasConsumed && !this.acted && performance.now() - this.startTime <= CLICK_MAX_MS;
    this.pending = null;
    if (!wasTap) return;

    const hit = this.cellAtClientPoint(event.clientX, event.clientY);
    if (!hit) return;

    // button is 2 for right click; pointerup reports 0 on some touch stacks.
    if (event.button === 2) {
      this.handlers.onOther(hit);
      return;
    }
    if (event.button !== 0) return;
    if (!this.handlers.wantsStroke(event)) return;

    // A tap is a one-cube stroke: same code path, so the rules see one action.
    // It must end like a stroke too, or `App.stroking` stays true and every
    // later hover is ignored (the cube that was clicked stays lit forever).
    this.beginStroke(hit);
    this.endStroke();
  };

  private onPointerCancel = (): void => {
    this.activePointer = null;
    this.dragging = false;
    this.consumed = false;
    this.armed = null;
    this.clearLongPress();
    this.endStroke();
  };

  private onPointerLeave = (): void => {
    if (this.activePointer === null) this.setHovered(null);
  };

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  /** Drop the hover state so the next move re-picks from scratch. */
  resetHover(): void {
    this.hovered = null;
    this.handlers.onHover(null);
  }

  dispose(): void {
    this.clearLongPress();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
  }
}

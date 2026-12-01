import * as THREE from 'three';
import type { CellPos } from '../logic/types';

export interface PointerHandlers {
  /** The cell under the pointer changed, or the pointer left the block. */
  onHover: (cell: CellPos | null) => void;
  /** A deliberate click/tap: use the current tool. */
  onPrimary: (cell: CellPos) => void;
  /** Right-click or a long press: use the other tool. */
  onSecondary: (cell: CellPos) => void;
}

export interface PointerOptions extends PointerHandlers {
  canvas: HTMLCanvasElement;
  camera: THREE.Camera;
  /** Resolve a ray to a cell. Supplied by whatever owns the block mesh. */
  pick: (raycaster: THREE.Raycaster) => CellPos | null;
}

/** Movement beyond this many CSS pixels turns a press into a camera drag. */
const DRAG_THRESHOLD_PX = 7;
/** A press longer than this (while still) becomes the secondary action. */
const LONG_PRESS_MS = 420;
/** Safety net: a press held this long is not treated as a click on release. */
const CLICK_MAX_MS = 900;

/**
 * Turns pointer events into grid actions, keeping camera movement and marking
 * strictly apart:
 *
 * - press and drag            -> camera orbit (OrbitControls owns the gesture)
 * - press and release in place -> primary action (current tool)
 * - right click               -> secondary action (the other tool)
 * - long press, no movement   -> secondary action, for touch
 *
 * OrbitControls listens on the same canvas; the two never conflict because this
 * class only acts when the pointer did not travel.
 */
export class PointerInput {
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: THREE.Camera;
  private readonly pick: (raycaster: THREE.Raycaster) => CellPos | null;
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
  /** Set when a long press already fired, so the release does not act twice. */
  private consumed = false;
  private longPressTimer: number | null = null;
  private hovered: CellPos | null = null;

  constructor(options: PointerOptions) {
    this.canvas = options.canvas;
    this.camera = options.camera;
    this.pick = options.pick;
    this.handlers = {
      onHover: options.onHover,
      onPrimary: options.onPrimary,
      onSecondary: options.onSecondary,
    };

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  /** Cell under a viewport point, in CSS pixels. */
  private cellAtClientPoint(clientX: number, clientY: number): CellPos | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.pick(this.raycaster);
  }

  private setHovered(cell: CellPos | null): void {
    if (cell === null && this.hovered === null) return;
    const same =
      cell !== null &&
      this.hovered !== null &&
      cell.x === this.hovered.x &&
      cell.y === this.hovered.y &&
      cell.z === this.hovered.z;
    if (same) return;
    this.hovered = cell;
    this.handlers.onHover(cell);
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private onPointerDown = (event: PointerEvent): void => {
    // A second finger means pinch/rotate, never a tap.
    if (this.activePointer !== null) {
      this.clearLongPress();
      this.dragging = true;
      this.consumed = true;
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

    // Long press is a touch/pen affordance. A mouse already has a right button,
    // and arming a timer for mouse drags would fire on a slow first move.
    if (event.button === 0 && event.pointerType !== 'mouse') {
      this.longPressTimer = window.setTimeout(() => {
        this.longPressTimer = null;
        if (this.activePointer === null) return;
        // Belt and braces: a press that drifted is a camera drag, not a tap.
        const drift = Math.hypot(this.lastX - this.startX, this.lastY - this.startY);
        if (this.dragging || drift > DRAG_THRESHOLD_PX) {
          this.dragging = true;
          return;
        }
        const cell = this.cellAtClientPoint(this.lastX, this.lastY);
        this.consumed = true;
        if (cell) this.handlers.onSecondary(cell);
      }, LONG_PRESS_MS);
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    this.lastX = event.clientX;
    this.lastY = event.clientY;

    if (this.activePointer === event.pointerId) {
      const dx = event.clientX - this.startX;
      const dy = event.clientY - this.startY;
      if (!this.dragging && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
        this.dragging = true;
        this.clearLongPress();
        // The pointer is now a camera control, so stop promising a target.
        this.setHovered(null);
      }
    }

    if (!this.dragging) {
      this.setHovered(this.cellAtClientPoint(event.clientX, event.clientY));
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.activePointer !== event.pointerId) return;

    const wasDragging = this.dragging;
    const wasConsumed = this.consumed;
    this.activePointer = null;
    this.dragging = false;
    this.consumed = false;
    this.clearLongPress();

    if (wasDragging || wasConsumed) return;
    if (performance.now() - this.startTime > CLICK_MAX_MS) return;

    const cell = this.cellAtClientPoint(event.clientX, event.clientY);
    if (!cell) return;

    // button is 2 for right click; pointerup reports 0 on some touch stacks.
    if (event.button === 2) this.handlers.onSecondary(cell);
    else this.handlers.onPrimary(cell);
  };

  private onPointerCancel = (): void => {
    this.activePointer = null;
    this.dragging = false;
    this.consumed = false;
    this.clearLongPress();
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

import * as THREE from 'three';

/** Which world axis a slice plane cuts. */
export type SliceAxis = 'x' | 'y' | 'z';

/** Visible layer counts: cells with coordinate < the count survive the slice. */
export interface SliceState {
  x: number;
  y: number;
  z: number;
}

export interface SliceDims {
  w: number;
  h: number;
  d: number;
}

interface SliceHandlesOptions {
  /** The `#app` element that also holds the canvas. */
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  dims: SliceDims;
  slice: SliceState;
  onChange: (axis: SliceAxis, value: number) => void;
  /** Double-click: restore this axis. */
  onReset: (axis: SliceAxis) => void;
}

interface DragState {
  axis: SliceAxis;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startValue: number;
  startedAt: number;
  moved: boolean;
  unitX: number;
  unitY: number;
  lengthSq: number;
  max: number;
}

const AXES: readonly SliceAxis[] = ['x', 'y', 'z'];
const AXIS_VECTOR: Record<SliceAxis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};
/** How far outside the cut face the grip floats, in cube lengths. */
const HANDLE_GAP = 0.62;
/** Keep a clamped grip inside the viewport. */
const EDGE_MARGIN = 32;

/**
 * Large, labelled slice grips positioned on the block's three cut faces.
 *
 * The grips are DOM elements projected from world points every frame, not 3D
 * meshes. That gives them a fixed, generous screen size (a 56 px target even when
 * the block is small), real focus/keyboard semantics, and a drag that never
 * competes with the canvas camera or the carving pointer state.
 *
 * Each grip sits just outside its cut plane and travels along that axis. The
 * label is the axis, the number is `visible / total`, and the accent colour is
 * the same on the grip and its focus ring. Dragging inward hides layers;
 * dragging outward restores them. Double-click restores that axis.
 */
export class SliceHandles {
  readonly root: HTMLDivElement;

  private readonly canvas: HTMLCanvasElement;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly dims: SliceDims;
  private readonly topBar: HTMLElement | null;
  private readonly panel: HTMLElement | null;
  private readonly onChange: (axis: SliceAxis, value: number) => void;
  private readonly onReset: (axis: SliceAxis) => void;

  private slice: SliceState;
  private lastTap: { axis: SliceAxis; at: number } | null = null;
  private readonly grips = new Map<SliceAxis, HTMLDivElement>();
  private readonly values = new Map<SliceAxis, HTMLSpanElement>();
  private drag: DragState | null = null;

  private readonly projected = new THREE.Vector3();
  private readonly world = new THREE.Vector3();
  private readonly worldPlus = new THREE.Vector3();

  constructor(options: SliceHandlesOptions) {
    this.canvas = options.canvas;
    this.camera = options.camera;
    this.dims = options.dims;
    this.topBar = options.container.querySelector('.bar--top');
    this.panel = options.container.querySelector('.panel');
    this.slice = { ...options.slice };
    this.onChange = options.onChange;
    this.onReset = options.onReset;

    this.root = document.createElement('div');
    this.root.className = 'slice-handles';
    this.root.setAttribute('aria-label', 'Slice grips');

    for (const axis of AXES) {
      const grip = document.createElement('div');
      grip.className = 'slice-handle';
      grip.dataset.axis = axis;
      grip.setAttribute('role', 'slider');
      grip.setAttribute('aria-label', `Slice ${axis.toUpperCase()}`);
      grip.tabIndex = 0;
      grip.title = `Drag along ${axis.toUpperCase()} to hide layers · double-click / double-tap to restore`;

      const axisLabel = document.createElement('span');
      axisLabel.className = 'slice-handle__axis';
      axisLabel.textContent = axis.toUpperCase();
      const value = document.createElement('span');
      value.className = 'slice-handle__value';
      grip.append(axisLabel, value);

      grip.addEventListener('pointerdown', (event) => this.onPointerDown(axis, event));
      grip.addEventListener('pointermove', (event) => this.onPointerMove(event));
      grip.addEventListener('pointerup', (event) => this.onPointerUp(event));
      grip.addEventListener('pointercancel', (event) => this.onPointerUp(event));
      grip.addEventListener('lostpointercapture', (event) => this.onPointerUp(event));
      grip.addEventListener('dblclick', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.onReset(axis);
      });
      grip.addEventListener('keydown', (event) => this.onKeyDown(axis, event));

      this.grips.set(axis, grip);
      this.values.set(axis, value);
      this.root.append(grip);
    }

    options.container.append(this.root);
    this.renderLabels();
    this.update();
  }

  /** Update the slice state without stealing focus or a drag. */
  setSlice(slice: SliceState): void {
    this.slice = { ...slice };
    this.renderLabels();
    this.update();
  }

  /** Cycle keyboard focus through the three grips. */
  focusNext(): void {
    const order: SliceAxis[] = ['x', 'y', 'z'];
    const active = document.activeElement;
    const current = order.findIndex((axis) => this.grips.get(axis) === active);
    const next = order[(current + 1) % order.length];
    this.grips.get(next)?.focus({ preventScroll: true });
  }

  /**
   * Project each grip from its cut-plane point to the viewport. Called once per
   * rendered frame, so orbiting and resizing keep the labels attached.
   */
  update(): void {
    const rect = this.canvas.getBoundingClientRect();
    const rootRect = this.root.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rootRect.width === 0) return;

    const topBar = this.topBar?.getBoundingClientRect();
    const panel = this.panel?.getBoundingClientRect();
    const topLimit = topBar ? topBar.bottom - rootRect.top + 34 : EDGE_MARGIN;
    const half = 30;

    for (const axis of AXES) {
      const grip = this.grips.get(axis);
      if (!grip) continue;
      const point = this.worldFor(axis);
      this.projected.copy(point).project(this.camera);
      if (!Number.isFinite(this.projected.x) || this.projected.z > 1) {
        grip.style.display = 'none';
        continue;
      }
      grip.style.display = '';
      let x = (this.projected.x * 0.5 + 0.5) * rect.width + rect.left - rootRect.left;
      let y = (-this.projected.y * 0.5 + 0.5) * rect.height + rect.top - rootRect.top;

      // Keep a grip out from under the HUD. The panel is the common collision on
      // a short landscape screen; the top bar catches a top grip on the same
      // layout. This is cheaper and more reliable than hoping the projection
      // lands in the gap.
      if (panel && panel.width > 0) {
        const px = panel.left - rootRect.left;
        if (x + half > px && x - half < px + panel.width && y + half > panel.top - rootRect.top) {
          // Left column (short landscape): move sideways; bottom sheet
          // (portrait): lift above it. There is no vertical room between the
          // top bar and a left panel, so shifting up would just hit the bar.
          if (panel.left + panel.width / 2 < rect.width / 2) {
            x = Math.max(x, panel.right - rootRect.left + half + 8);
          } else {
            y = panel.top - rootRect.top - half - 6;
          }
        }
      }
      y = Math.max(topLimit, y);
      x = Math.max(EDGE_MARGIN, Math.min(rect.width - EDGE_MARGIN, x));
      y = Math.max(EDGE_MARGIN, Math.min(rect.height - EDGE_MARGIN, y));
      grip.style.left = `${x}px`;
      grip.style.top = `${y}px`;
    }
  }

  dispose(): void {
    this.root.remove();
    this.drag = null;
    this.grips.clear();
    this.values.clear();
  }

  // --------------------------------------------------------------- geometry

  private maxFor(axis: SliceAxis): number {
    return axis === 'x' ? this.dims.w : axis === 'y' ? this.dims.h : this.dims.d;
  }

  /**
   * Grip centre in world space. The cut plane is at `slice - dimension / 2`;
   * the grip floats just outside it so it never z-fights with the cube face.
   */
  private worldFor(axis: SliceAxis): THREE.Vector3 {
    const { w, h, d } = this.dims;
    const x = this.slice.x - w / 2 + HANDLE_GAP;
    const y = this.slice.y - h / 2 + HANDLE_GAP;
    const z = this.slice.z - d / 2 + HANDLE_GAP;
    // X and Z sit on the upper corners of their faces rather than the centre:
    // a grip on the centre covers the cube a player is most likely to aim at.
    // Y stays centred above the top face.
    if (axis === 'x') return this.world.set(x, h / 2 - 0.7, d / 2 - 0.7);
    if (axis === 'y') return this.world.set(0, y, 0);
    return this.world.set(-w / 2 + 0.7, h / 2 - 0.7, z);
  }

  /** Canvas-pixel position of a world point. */
  private projectToCanvas(point: THREE.Vector3): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    this.projected.copy(point).project(this.camera);
    return {
      x: (this.projected.x * 0.5 + 0.5) * rect.width,
      y: (-this.projected.y * 0.5 + 0.5) * rect.height,
    };
  }

  /** Screen direction of one positive axis step at the current grip. */
  private screenAxis(axis: SliceAxis): { unitX: number; unitY: number; lengthSq: number } {
    const start = this.projectToCanvas(this.worldFor(axis));
    this.worldPlus.copy(this.worldFor(axis)).add(AXIS_VECTOR[axis]);
    const end = this.projectToCanvas(this.worldPlus);
    const unitX = end.x - start.x;
    const unitY = end.y - start.y;
    return { unitX, unitY, lengthSq: unitX * unitX + unitY * unitY };
  }

  // ------------------------------------------------------------------ input

  private onPointerDown(axis: SliceAxis, event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const grip = this.grips.get(axis);
    if (!grip) return;
    grip.setPointerCapture(event.pointerId);
    grip.focus({ preventScroll: true });
    const unit = this.screenAxis(axis);
    this.drag = {
      axis,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startValue: this.slice[axis],
      startedAt: performance.now(),
      moved: false,
      unitX: unit.unitX,
      unitY: unit.unitY,
      lengthSq: unit.lengthSq,
      max: this.maxFor(axis),
    };
  }

  private onPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    // A degenerate screen projection (axis pointing straight at the camera)
    // gives no useful drag direction; hold the current value instead of jumping.
    if (drag.lengthSq < 9) return;
    const dx = event.clientX - drag.startClientX;
    const dy = event.clientY - drag.startClientY;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    const layers = Math.round(
      drag.startValue + (dx * drag.unitX + dy * drag.unitY) / drag.lengthSq,
    );
    const value = Math.max(1, Math.min(drag.max, layers));
    if (value === this.slice[drag.axis]) return;
    this.slice[drag.axis] = value;
    this.onChange(drag.axis, value);
  }

  private onPointerUp(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const grip = this.grips.get(drag.axis);
    if (grip?.hasPointerCapture(event.pointerId)) {
      grip.releasePointerCapture(event.pointerId);
    }
    // A double-tap is the touch equivalent of double-click: restore that axis.
    // The browser's dblclick is unreliable on touch, so detect it here too.
    const now = performance.now();
    if (!drag.moved && now - drag.startedAt < 300) {
      if (this.lastTap && this.lastTap.axis === drag.axis && now - this.lastTap.at < 380) {
        this.lastTap = null;
        this.onReset(drag.axis);
      } else {
        this.lastTap = { axis: drag.axis, at: now };
      }
    } else {
      this.lastTap = null;
    }
    this.drag = null;
  }

  private onKeyDown(axis: SliceAxis, event: KeyboardEvent): void {
    const max = this.maxFor(axis);
    let value: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      value = Math.min(max, this.slice[axis] + 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      value = Math.max(1, this.slice[axis] - 1);
    } else if (event.key === 'Home') {
      value = 1;
    } else if (event.key === 'End') {
      value = max;
    }
    if (value === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (value === this.slice[axis]) return;
    this.slice[axis] = value;
    this.onChange(axis, value);
  }

  private renderLabels(): void {
    for (const axis of AXES) {
      const grip = this.grips.get(axis);
      const value = this.values.get(axis);
      if (!grip || !value) continue;
      const max = this.maxFor(axis);
      value.textContent = `${this.slice[axis]}/${max}`;
      grip.dataset.sliced = this.slice[axis] < max ? 'true' : 'false';
      grip.setAttribute('aria-valuemin', '1');
      grip.setAttribute('aria-valuemax', String(max));
      grip.setAttribute('aria-valuenow', String(this.slice[axis]));
      grip.setAttribute('aria-valuetext', `${this.slice[axis]} of ${max} layers visible`);
    }
  }
}

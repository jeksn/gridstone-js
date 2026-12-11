import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CubeBoard } from '../logic/board';
import type { CubePuzzle } from '../logic/puzzle';
import type { FaceDir } from '../logic/faces';
import type { CellPos } from '../logic/types';
import { CUBE_SIZE, puzzleOffset } from './layout';

/**
 * The block's palette. Flat colours on purpose: Picross 3D's block is a clean
 * solid you can read numbers on, not a mineral sample. Nothing here is textured,
 * so a cube changes colour in one line and the shape of the block stays the only
 * thing worth looking at.
 */
export const STONE = new THREE.Color('#a9c7e8');
export const PAINTED = new THREE.Color('#f6c96b');
/** The finished sculpture: every surviving cube shares one warm reveal colour. */
const REVEALED = new THREE.Color('#f4c76a');
/** The cube under the pointer: a step lighter than its neighbours. */
const HOVER = new THREE.Color('#cfe2f8');
/** Shown briefly on a cube whose chisel was refused. */
export const REJECT_COLOR = new THREE.Color('#ef5a63');

/** A cube plus the face the pointer is actually on. */
export interface PickResult {
  cell: CellPos;
  dir: FaceDir;
}

/** Face normal and the rotation that puts a +z-facing quad onto it. */
const NORMAL: Record<FaceDir, THREE.Vector3> = {
  '+x': new THREE.Vector3(1, 0, 0),
  '-x': new THREE.Vector3(-1, 0, 0),
  '+y': new THREE.Vector3(0, 1, 0),
  '-y': new THREE.Vector3(0, -1, 0),
  '+z': new THREE.Vector3(0, 0, 1),
  '-z': new THREE.Vector3(0, 0, -1),
};

const FACE_ROTATION: Record<FaceDir, THREE.Quaternion> = {
  '+x': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
  '-x': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2),
  '+y': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
  '-y': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
  '+z': new THREE.Quaternion(),
  '-z': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
};

/**
 * The target frame drawn on the face under the pointer: one rounded rectangle,
 * no fill to speak of. A bright outline reads from any angle and never hides the
 * clue number sitting inside it.
 */
function ringTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('could not get a 2D context for the hover ring');

  // A wash inside the frame, so the face brightens as well as outlines.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.roundRect(size * 0.09, size * 0.09, size * 0.82, size * 0.82, size * 0.18);
  ctx.fill();

  ctx.strokeStyle = '#f97316';
  ctx.lineWidth = size * 0.055;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.roundRect(size * 0.12, size * 0.12, size * 0.76, size * 0.76, size * 0.14);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/**
 * Renders one puzzle's block as a single `InstancedMesh` and maps raycast hits
 * back to grid cells and faces.
 *
 * One instance per *standing* cube: the instances are rebuilt from the board
 * whenever a cube is removed, so `instanceId` indexes straight into the live
 * cell list and the raycaster can never hit a chiselled-away cube.
 */
export class BlockView {
  readonly mesh: THREE.InstancedMesh;
  /** Frame drawn on the face under the pointer. Owned by the caller's scene. */
  readonly faceGlow: THREE.Mesh;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly glowMaterial: THREE.MeshBasicMaterial;
  private readonly ring: THREE.CanvasTexture;
  private readonly offset: THREE.Vector3;

  /** instanceId -> cell, rebuilt in lockstep with the instance matrices. */
  private cells: CellPos[] = [];
  /** cell key -> instanceId, so hover does not scan the whole block. */
  private instanceIds = new Map<string, number>();
  /** Last board synced, so hover/flash can restore the correct colour. */
  private board: CubeBoard | null = null;
  private hovered: CellPos | null = null;
  /** After a win every cube is part of the sculpture, so they share a colour. */
  private revealed = false;

  private static readonly dummy = new THREE.Object3D();

  constructor(puzzle: CubePuzzle, maxAnisotropy = 4) {
    // Centred on the origin so the camera can orbit the middle of the block.
    this.offset = puzzleOffset(puzzle);

    // A tiny bevel, not a pillow: the seams read as a grid and each cube keeps a
    // crisp voxel edge at the pixel-art scale the rest of the chrome uses.
    this.geometry = new RoundedBoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE, 1, 0.02);
    this.material = new THREE.MeshStandardMaterial({
      color: '#ffffff', // modulated per instance through instanceColor
      roughness: 0.72,
      metalness: 0,
      envMapIntensity: 0.55,
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, puzzle.cellCount);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // Instances are rewritten on every move, so skip frustum culling bookkeeping.
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.name = 'block';

    this.ring = ringTexture(maxAnisotropy);
    this.glowMaterial = new THREE.MeshBasicMaterial({
      map: this.ring,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.faceGlow = new THREE.Mesh(new THREE.PlaneGeometry(CUBE_SIZE, CUBE_SIZE), this.glowMaterial);
    this.faceGlow.visible = false;
    this.faceGlow.renderOrder = 12;
    this.faceGlow.name = 'face-glow';
  }

  /** World-space centre of a grid cell. */
  worldPosition(x: number, y: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(x + this.offset.x, y + this.offset.y, z + this.offset.z);
  }

  /** Base colour of a cell: one of two flat colours, or the reveal gold. */
  private colourOf(cell: CellPos, board: CubeBoard | null = this.board): THREE.Color {
    if (this.revealed) return REVEALED;
    const painted = board?.isPainted(cell.x, cell.y, cell.z) ?? false;
    return painted ? PAINTED : STONE;
  }

  /** Rewrite every instance from the board state. Cheap at prototype sizes. */
  sync(
    board: CubeBoard,
    isVisible?: (x: number, y: number, z: number) => boolean,
  ): void {
    this.board = board;
    const present = board.presentCells();
    this.cells = isVisible
      ? present.filter((c) => isVisible(c.x, c.y, c.z))
      : present;
    this.hovered = null;
    this.faceGlow.visible = false;

    const { dummy } = BlockView;
    const count = this.cells.length;
    this.instanceIds.clear();

    for (let i = 0; i < count; i++) {
      const cell = this.cells[i];
      this.instanceIds.set(cellKey(cell), i);
      dummy.position.set(cell.x + this.offset.x, cell.y + this.offset.y, cell.z + this.offset.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);
      this.mesh.setColorAt(i, this.colourOf(cell, board));
    }

    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Repaint one cube after a brush stroke, without rebuilding the block. */
  syncOne(board: CubeBoard, cell: CellPos): void {
    this.board = board;
    const id = this.instanceOf(cell);
    if (id < 0) return;
    if (this.hovered && sameCell(this.hovered, cell)) this.mesh.setColorAt(id, HOVER);
    else this.mesh.setColorAt(id, this.colourOf(cell, board));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /**
   * Switch the block to its finished look: every standing cube is part of the
   * shape now, so unified gold reads as one object instead of a mix of stone and
   * old brush notes. The numbers are hidden by the caller at the same moment.
   */
  setRevealed(on: boolean, board: CubeBoard | null = this.board): void {
    this.revealed = on;
    if (!board) return;
    if (on) {
      this.hovered = null;
      this.faceGlow.visible = false;
    }
    // `this.cells` is the visible instance list, not every board cell, so this
    // stays aligned with instance ids even if a slice is active.
    for (let i = 0; i < this.cells.length; i++) {
      this.mesh.setColorAt(i, this.colourOf(this.cells[i], board));
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private instanceOf(cell: CellPos): number {
    return this.instanceIds.get(cellKey(cell)) ?? -1;
  }

  /** Instance id of the cell under the pointer, or -1. */
  instanceAt(cell: CellPos): number {
    return this.instanceOf(cell);
  }

  /**
   * First cube the ray meets, with the face it hit. The face comes from which
   * side of the cube centre the hit point lies on, which is exact for
   * axis-aligned cubes and avoids trusting interpolated normals.
   */
  pick(raycaster: THREE.Raycaster): PickResult | null {
    const hits = raycaster.intersectObject(this.mesh, false);
    for (const hit of hits) {
      const id = hit.instanceId;
      if (id === undefined) continue;
      const cell = this.cells[id];
      if (!cell) continue;

      // Bevels can swallow a hit point, so fall back to the ray direction.
      const centre = this.worldPosition(cell.x, cell.y, cell.z);
      const local = hit.point.clone().sub(centre);
      const ax = Math.abs(local.x);
      const ay = Math.abs(local.y);
      const az = Math.abs(local.z);
      let dir: FaceDir;
      if (ax >= ay && ax >= az) dir = local.x >= 0 ? '+x' : '-x';
      else if (ay >= az) dir = local.y >= 0 ? '+y' : '-y';
      else dir = local.z >= 0 ? '+z' : '-z';

      return { cell, dir };
    }
    return null;
  }

  /** Light the hovered cube and pin a frame to the face under the pointer. */
  setHover(hit: PickResult | null): void {
    // The finished sculpture is a display piece, not a target.
    if (this.revealed) {
      this.faceGlow.visible = false;
      return;
    }

    // Restore whatever was lit before.
    if (this.hovered) {
      const previous = this.instanceOf(this.hovered);
      if (previous >= 0) this.mesh.setColorAt(previous, this.colourOf(this.hovered));
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
      this.hovered = null;
    }

    if (!hit) {
      this.faceGlow.visible = false;
      return;
    }

    const id = this.instanceOf(hit.cell);
    if (id < 0) {
      this.faceGlow.visible = false;
      return;
    }

    // Lighten the cube but leave its size alone: a cube that grows swallows the
    // clue number printed on the very face the player is trying to read.
    this.hovered = hit.cell;
    this.mesh.setColorAt(id, HOVER);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    const normal = NORMAL[hit.dir];
    this.faceGlow.position.set(
      hit.cell.x + this.offset.x + normal.x * (CUBE_SIZE / 2 + 0.012),
      hit.cell.y + this.offset.y + normal.y * (CUBE_SIZE / 2 + 0.012),
      hit.cell.z + this.offset.z + normal.z * (CUBE_SIZE / 2 + 0.012),
    );
    this.faceGlow.quaternion.copy(FACE_ROTATION[hit.dir]);
    this.faceGlow.visible = true;
  }

  /**
   * Flash one cube red and fade back. This is how a refused chisel announces
   * itself: the silent version was indistinguishable from a broken button.
   */
  flashCell(cell: CellPos, color: THREE.Color = REJECT_COLOR, durationMs = 480): void {
    const id = this.instanceOf(cell);
    if (id < 0) return;
    this.mesh.setColorAt(id, color);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    window.setTimeout(() => {
      // The block may have been rebuilt in the meantime; only restore if this
      // instance still stands for the same cell.
      const now = this.cells[id];
      if (!now || !sameCell(now, cell)) return;
      this.mesh.setColorAt(
        id,
        this.hovered && sameCell(this.hovered, cell) ? HOVER : this.colourOf(cell),
      );
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }, durationMs);
  }

  dispose(): void {
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.faceGlow.geometry.dispose();
    this.ring.dispose();
    this.glowMaterial.dispose();
  }
}

function sameCell(a: CellPos, b: CellPos): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function cellKey(cell: CellPos): string {
  return `${cell.x},${cell.y},${cell.z}`;
}

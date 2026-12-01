import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CubeBoard } from '../logic/board';
import type { CubePuzzle } from '../logic/puzzle';
import type { CellPos } from '../logic/types';
import { CUBE_SIZE, puzzleOffset } from './layout';

const STONE = new THREE.Color('#67809f');
const PAINTED = new THREE.Color('#ffb06a');
/** Shown briefly on a cube whose chisel was refused. */
export const REJECT_COLOR = new THREE.Color('#ff5a68');

/**
 * Renders one puzzle's block as a single `InstancedMesh` and maps raycast hits
 * back to grid cells.
 *
 * One instance per *standing* cube: the instances are rebuilt from the board
 * whenever a cube is removed, so `instanceId` indexes straight into the live
 * cell list and the raycaster can never hit a chiselled-away cube.
 */
export class BlockView {
  readonly mesh: THREE.InstancedMesh;
  readonly hoverOutline: THREE.LineSegments;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly outlineGeometry: THREE.BufferGeometry;
  private readonly outlineMaterial: THREE.LineBasicMaterial;
  private readonly offset: THREE.Vector3;

  /** instanceId -> cell, rebuilt in lockstep with the instance matrices. */
  private cells: CellPos[] = [];
  /** Last board synced, so a flash can restore the correct colour. */
  private board: CubeBoard | null = null;

  private static readonly dummy = new THREE.Object3D();

  constructor(puzzle: CubePuzzle) {
    // Centred on the origin so the camera can orbit the middle of the block.
    this.offset = puzzleOffset(puzzle);

    // Slightly inset with a soft bevel: the gaps read as cube seams and the
    // bevels catch the key light.
    this.geometry = new RoundedBoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE, 2, 0.07);
    this.material = new THREE.MeshStandardMaterial({
      color: '#ffffff', // modulated per instance through instanceColor
      roughness: 0.72,
      metalness: 0.06,
      flatShading: false,
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, puzzle.cellCount);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // Instances are rewritten on every move, so skip frustum culling bookkeeping.
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;

    this.outlineGeometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    this.outlineMaterial = new THREE.LineBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.hoverOutline = new THREE.LineSegments(this.outlineGeometry, this.outlineMaterial);
    this.hoverOutline.visible = false;
    this.hoverOutline.renderOrder = 10;
  }

  /** World-space centre of a grid cell. */
  worldPosition(x: number, y: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
    return target.set(x + this.offset.x, y + this.offset.y, z + this.offset.z);
  }

  /** Rewrite every instance from the board state. Cheap at prototype sizes. */
  sync(board: CubeBoard): void {
    this.board = board;
    this.cells = board.presentCells();
    const { dummy } = BlockView;
    const count = this.cells.length;

    for (let i = 0; i < count; i++) {
      const { x, y, z } = this.cells[i];
      dummy.position.set(x + this.offset.x, y + this.offset.y, z + this.offset.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);
      this.mesh.setColorAt(i, board.isPainted(x, y, z) ? PAINTED : STONE);
    }

    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Repaint one cube after a brush stroke, without rebuilding the block. */
  syncOne(board: CubeBoard, cell: CellPos): void {
    this.board = board;
    const instanceId = this.instanceOf(cell);
    if (instanceId < 0) return;
    this.mesh.setColorAt(instanceId, this.paintOf(cell));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Cell under an intersection, or null if the hit was not a cube. */
  cellAt(intersection: THREE.Intersection): CellPos | null {
    const id = intersection.instanceId;
    if (id === undefined) return null;
    return this.cells[id] ?? null;
  }

  /** First cube the ray meets, skipping the gaps between instances. */
  pick(raycaster: THREE.Raycaster): CellPos | null {
    const hits = raycaster.intersectObject(this.mesh, false);
    for (const hit of hits) {
      const cell = this.cellAt(hit);
      if (cell) return cell;
    }
    return null;
  }

  setHover(cell: CellPos | null): void {
    if (!cell) {
      this.hoverOutline.visible = false;
      return;
    }
    this.worldPosition(cell.x, cell.y, cell.z, this.hoverOutline.position);
    this.hoverOutline.visible = true;
  }

  /** instanceId of a cell, or -1 when it is not standing. */
  private instanceOf(cell: CellPos): number {
    return this.cells.findIndex(
      (c) => c.x === cell.x && c.y === cell.y && c.z === cell.z,
    );
  }

  private paintOf(cell: CellPos): THREE.Color {
    return this.board?.isPainted(cell.x, cell.y, cell.z) ? PAINTED : STONE;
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
      if (!now || now.x !== cell.x || now.y !== cell.y || now.z !== cell.z) return;
      this.mesh.setColorAt(id, this.paintOf(cell));
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }, durationMs);
  }

  dispose(): void {
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.outlineGeometry.dispose();
    this.outlineMaterial.dispose();
  }
}

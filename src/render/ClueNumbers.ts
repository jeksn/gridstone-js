import * as THREE from 'three';
import type { CubeBoard } from '../logic/board';
import type { CubePuzzle } from '../logic/puzzle';
import { exposedFaces, type FaceDir } from '../logic/faces';
import { CUBE_SIZE, puzzleOffset } from './layout';

/** Numbers sit a hair proud of the cube face so they never z-fight with it. */
const FACE_OFFSET = CUBE_SIZE / 2 + 0.008;
/** Smaller than the face's flat area, so the bevel stays clear. */
const PLANE_SIZE = 0.58;

/** Rotates a +z-facing plane onto each cube face, keeping the digit upright. */
const ORIENTATION: Record<FaceDir, THREE.Quaternion> = {
  '+x': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
  '-x': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2),
  '+y': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
  '-y': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
  '+z': new THREE.Quaternion(),
  '-z': new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
};

/** Unit normal of each face, for pushing the number off the surface. */
const NORMAL: Record<FaceDir, THREE.Vector3> = {
  '+x': new THREE.Vector3(1, 0, 0),
  '-x': new THREE.Vector3(-1, 0, 0),
  '+y': new THREE.Vector3(0, 1, 0),
  '-y': new THREE.Vector3(0, -1, 0),
  '+z': new THREE.Vector3(0, 0, 1),
  '-z': new THREE.Vector3(0, 0, -1),
};

/**
 * A digit drawn to a canvas. Kept procedural so the build ships no font files,
 * matching the original game's "no art assets" rule.
 */
function digitTexture(value: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('could not get a 2D context for clue numbers');

  const text = String(value);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(size * 0.66)}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.lineJoin = 'round';

  // A dark halo keeps the number readable on both the blue stone and the warm
  // keep-notes, without needing a per-colour texture.
  ctx.strokeStyle = 'rgba(9, 13, 19, 0.9)';
  ctx.lineWidth = size * 0.1;
  ctx.strokeText(text, size / 2, size / 2 + size * 0.02);
  ctx.fillStyle = '#f6f9ff';
  ctx.fillText(text, size / 2, size / 2 + size * 0.02);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * The clue numbers printed on every exposed cube face — the thing that makes a
 * Picross 3D puzzle solvable at all.
 *
 * Rendered as one `InstancedMesh` of quads per distinct clue value, so a number
 * costs 2 triangles and a texture that is shared by every face showing it. A
 * fully solid 5×5×5 needs six meshes for digits 1–5; carving on only ever adds
 * faces to the same set.
 */
export class ClueNumbers {
  readonly object3d = new THREE.Group();

  private readonly geometry = new THREE.PlaneGeometry(PLANE_SIZE, PLANE_SIZE);
  private readonly offset: THREE.Vector3;
  /** Upper bound on exposed faces, used to size each instance buffer once. */
  private readonly capacity: number;
  private readonly meshes = new Map<number, THREE.InstancedMesh>();
  private readonly materials = new Map<number, THREE.MeshBasicMaterial>();

  private static readonly dummy = new THREE.Object3D();

  constructor(puzzle: CubePuzzle) {
    this.capacity = puzzle.cellCount * 6; // every cube could expose all six faces
    this.offset = puzzleOffset(puzzle);
    this.object3d.name = 'clue-numbers';
  }

  get visible(): boolean {
    return this.object3d.visible;
  }

  setVisible(visible: boolean): void {
    this.object3d.visible = visible;
  }

  /** Rebuild every number from the current board. */
  sync(board: CubeBoard): void {
    const faces = exposedFaces(board);

    const byValue = new Map<number, typeof faces>();
    for (const face of faces) {
      const bucket = byValue.get(face.clue);
      if (bucket) bucket.push(face);
      else byValue.set(face.clue, [face]);
    }

    for (const mesh of this.meshes.values()) mesh.count = 0;

    const { dummy } = ClueNumbers;
    for (const [value, list] of byValue) {
      const mesh = this.meshFor(value);
      for (let i = 0; i < list.length; i++) {
        const face = list[i];
        const normal = NORMAL[face.dir];
        dummy.position.set(
          face.x + this.offset.x + normal.x * FACE_OFFSET,
          face.y + this.offset.y + normal.y * FACE_OFFSET,
          face.z + this.offset.z + normal.z * FACE_OFFSET,
        );
        dummy.quaternion.copy(ORIENTATION[face.dir]);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.count = list.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = true;
    }
  }

  private meshFor(value: number): THREE.InstancedMesh {
    const existing = this.meshes.get(value);
    if (existing) return existing;

    const material = new THREE.MeshBasicMaterial({
      map: digitTexture(value),
      transparent: true,
      alphaTest: 0.15,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.InstancedMesh(this.geometry, material, this.capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    // Numbers are decoration: never let them cast or catch shadows.
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.count = 0;
    mesh.name = `clue-${value}`;

    this.materials.set(value, material);
    this.meshes.set(value, mesh);
    this.object3d.add(mesh);
    return mesh;
  }

  /** How many numbers are currently drawn, for tests and diagnostics. */
  get faceCount(): number {
    let total = 0;
    for (const mesh of this.meshes.values()) total += mesh.count;
    return total;
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) mesh.dispose();
    for (const material of this.materials.values()) {
      material.map?.dispose();
      material.dispose();
    }
    this.geometry.dispose();
    this.object3d.clear();
    this.meshes.clear();
    this.materials.clear();
  }
}

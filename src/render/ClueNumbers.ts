import * as THREE from 'three';
import type { CubeBoard } from '../logic/board';
import type { CubePuzzle } from '../logic/puzzle';
import { exposedFaces, type FaceDir } from '../logic/faces';
import { CUBE_SIZE, puzzleOffset } from './layout';

/** Numbers sit a hair proud of the cube face so they never z-fight with it. */
const FACE_OFFSET = CUBE_SIZE / 2 + 0.008;
/** The quad on each face. A little smaller than the face, so bevels stay clean. */
const PLANE_SIZE = CUBE_SIZE * 0.72;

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

/** Deep slate ink on a pale cube: the highest contrast pairing in the palette. */
const INK = 'rgba(22, 40, 62, 0.95)';
/** A settled line has nothing left to say, so its numbers step back. */
const INK_SETTLED = 'rgba(22, 40, 62, 0.3)';

/** Which clue the faces carry. */
export type ClueMode = 'total' | 'runs';

/**
 * A clue drawn to a canvas: one number for the total, or a run strip like
 * `1 2 1`. Kept procedural so the build ships no font files, matching the
 * original game's "no art assets" rule.
 *
 * Centred with the glyph's own metrics rather than the em box: a bold digit sits
 * off-centre inside its line height, and on a cube face an optical offset of a
 * couple of pixels is the difference between "printed on" and "floating near".
 *
 * Drawn at 256², not 128²: numbers on the top and side faces are seen at a
 * grazing angle, and at 128 they blurred into grey smudges there.
 */
function clueTexture(
  label: readonly number[],
  settled: boolean,
  anisotropy: number,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('could not get a 2D context for clue numbers');

  // A line with no shape cubes in it prints a single 0, as a nonogram would.
  const digits = label.length > 0 ? label : [0];
  const slots = digits.length;
  const texts = digits.map(String);

  // One digit gets the full face. A strip starts as large as a pair of digits
  // would allow and is then scaled down until it fits with real gaps: at cube
  // size the difference between `1 1` and `11` is the whole clue.
  let typeSize = size * (slots === 1 ? 0.6 : 0.5);
  let widths: number[] = [];
  let gap = 0;
  let total = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    ctx.font = `600 ${typeSize}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    widths = texts.map((text) => ctx.measureText(text).width);
    gap = typeSize * 0.55;
    total = widths.reduce((a, b) => a + b, 0) + gap * (slots - 1);
    if (total <= size * 0.92) break;
    typeSize *= (size * 0.92) / total;
  }

  ctx.font = `600 ${typeSize}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = settled ? INK_SETTLED : INK;

  let x = (size - total) / 2;
  for (let i = 0; i < slots; i++) {
    const metrics = ctx.measureText(texts[i]);
    const ascent = metrics.actualBoundingBoxAscent;
    const descent = metrics.actualBoundingBoxDescent;
    const y = size / 2 + (ascent - descent) / 2;
    ctx.fillText(texts[i], x + widths[i] / 2, y);
    x += widths[i] + gap;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/**
 * The clue numbers printed on every exposed cube face — the thing that makes a
 * Picross 3D puzzle solvable at all.
 *
 * Rendered as one `InstancedMesh` of quads per (value, settled) pair, so a number
 * costs 2 triangles and a texture shared by every face showing it. A fully solid
 * 5×5×5 needs a handful of meshes; carving on only ever adds faces to the same
 * set. Numbers whose line is already carved down to its answer are drawn faded,
 * which is how the block tells the player "stop counting here".
/**
 * The clue numbers printed on every exposed cube face — the thing that makes a
 * puzzle solvable at all.
 *
 * Rendered as one `InstancedMesh` of quads per distinct clue, so a number costs
 * 2 triangles and a texture shared by every face showing it. A fully solid
 * 5×5×5 needs a handful of meshes; carving on only ever adds faces to the same
 * set. Clues whose line is already carved down to its answer are drawn faded,
 * which is how the block tells the player "stop counting here".
 *
 * Two ways to read a face, chosen with `ClueMode`: the **total** (how many shape
 * cubes are in the line, which is what the 3D game prints) or the **runs** (the
 * `1 2 1` pattern of the nonogram). Runs say strictly more — they pin down where
 * the cubes can be — and they cost nothing extra here because both are just a
 * label drawn on the same quad.
 */
export class ClueNumbers {
  readonly object3d = new THREE.Group();

  private readonly geometry = new THREE.PlaneGeometry(PLANE_SIZE, PLANE_SIZE);
  private readonly offset: THREE.Vector3;
  /** Upper bound on exposed faces, used to size each instance buffer once. */
  private readonly capacity: number;
  /** Filtering level for the digit textures, from the renderer's capability. */
  private readonly anisotropy: number;
  private readonly mode: ClueMode;
  /** Keyed by label and settled state, so identical clues share one texture. */
  private readonly meshes = new Map<string, THREE.InstancedMesh>();
  private readonly materials = new Map<string, THREE.MeshBasicMaterial>();

  private static readonly dummy = new THREE.Object3D();

  constructor(puzzle: CubePuzzle, maxAnisotropy = 4, mode: ClueMode = 'total') {
    this.capacity = puzzle.cellCount * 6; // every cube could expose all six faces
    this.anisotropy = maxAnisotropy;
    this.mode = mode;
    this.offset = puzzleOffset(puzzle);
    this.object3d.name = 'clue-numbers';
  }

  get visible(): boolean {
    return this.object3d.visible;
  }

  setVisible(visible: boolean): void {
    this.object3d.visible = visible;
  }

  /** What this face is labelled with, in the current mode. */
  private labelFor(clue: number, runs: readonly number[]): number[] {
    if (this.mode === 'runs' && runs.length > 0) return [...runs];
    // A line with no shape cubes in it prints 0 in either mode.
    return [clue];
  }

  /** Rebuild every number from the current board and slice visibility. */
  sync(board: CubeBoard, isVisible?: (x: number, y: number, z: number) => boolean): void {
    const faces = exposedFaces(board, isVisible);

    const byKey = new Map<string, typeof faces>();
    for (const face of faces) {
      const label = this.labelFor(face.clue, face.runs);
      const key = keyFor(label, face.settled);
      const bucket = byKey.get(key);
      if (bucket) bucket.push(face);
      else byKey.set(key, [face]);
    }

    for (const mesh of this.meshes.values()) mesh.count = 0;

    const { dummy } = ClueNumbers;
    for (const [key, list] of byKey) {
      const first = list[0];
      const label = this.labelFor(first.clue, first.runs);
      const mesh = this.meshFor(key, label, first.settled);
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

  private meshFor(key: string, label: readonly number[], settled: boolean): THREE.InstancedMesh {
    const existing = this.meshes.get(key);
    if (existing) return existing;

    const material = new THREE.MeshBasicMaterial({
      map: clueTexture(label, settled, this.anisotropy),
      transparent: true,
      alphaTest: 0.02,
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
    mesh.name = `clue-${label.join('-')}${settled ? '-settled' : ''}`;

    this.materials.set(key, material);
    this.meshes.set(key, mesh);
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

function keyFor(label: readonly number[], settled: boolean): string {
  return `${label.join('.')}${settled ? '|s' : ''}`;
}

import * as THREE from 'three';
import type { CubePuzzle } from '../logic/puzzle';

/**
 * The block is centred on the origin, so a cube at (x, y, z) sits at
 * grid position plus this offset. Shared by the cube mesh, the clue numbers and
 * the hover outline so they can never drift apart.
 */
export function blockOffset(
  w: number,
  h: number,
  d: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  return target.set(-(w - 1) / 2, -(h - 1) / 2, -(d - 1) / 2);
}

/** Convenience for `blockOffset` from a puzzle. */
export function puzzleOffset(puzzle: CubePuzzle, target = new THREE.Vector3()): THREE.Vector3 {
  return blockOffset(puzzle.w, puzzle.h, puzzle.d, target);
}

/** Cube edge length. Slightly under 1 so the seams read as a grid. */
export const CUBE_SIZE = 0.94;

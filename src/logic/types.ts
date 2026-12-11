/**
 * Shared vocabulary for the puzzle logic layer.
 *
 * This module — and everything else under `src/logic` — is plain TypeScript
 * with no three.js, DOM or browser dependency, so the rules can be unit
 * tested headlessly and reused by any presentation layer.
 */

import type { WorldId } from './worlds';

/**
 * Grid coordinates. All are zero-based.
 *
 * - `x` runs 0..w-1, `y` runs 0..h-1 (0 is the *bottom* layer), `z` runs 0..d-1.
 *
 * The LÖVE original used 1-based arrays; the index order is unchanged so the
 * clue formulas port across literally.
 */
export interface CellPos {
  x: number;
  y: number;
  z: number;
}

/** Mark state of one cell. Carve puzzles start solid, so the default is 1. */
export type CellState = 0 | 1;

/**
 * Which axis a line runs along, named for the axis that varies:
 *
 * - `'v'` — vertical, varies `y`, addressed by (x, z)
 * - `'x'` — varies `x`, addressed by (y, z)
 * - `'z'` — varies `z`, addressed by (y, x)
 */
export type LineAxis = 'v' | 'x' | 'z';

/** Chisel breaks cubes away; brush paints "keep" notes onto them. */
export type Tool = 'chisel' | 'brush';

export type GameStatus = 'playing' | 'won' | 'lost';

/**
 * A sculpture definition. `layers` is listed bottom-to-top, one entry per
 * height level, each holding one string per depth row (z) of `w` characters:
 * `#` is a cube, anything else is empty. This is exactly the shape produced by
 * `Loader.parseCube` in the original, and what the JSON exporter emits.
 */
export interface PuzzleDefinition {
  id: string;
  name: string;
  layers: string[][];
}

/** On-disk puzzle format written by `tools/export-puzzles.mjs`. */
export interface PuzzleJson extends PuzzleDefinition {
  size: { w: number; h: number; d: number };
  /** The setting this sculpture belongs to. */
  world: WorldId;
  /** Position within the world, ascending with difficulty. */
  order: number;
}

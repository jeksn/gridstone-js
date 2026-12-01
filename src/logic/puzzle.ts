import type { PuzzleDefinition, PuzzleJson } from './types';

/**
 * A sculpture puzzle: the hidden shape plus the line clues the player deduces
 * it from.
 *
 * Port of `src/cube.lua` (`Cube`). The only structural change is flat typed
 * arrays instead of nested Lua tables, which keeps indexing explicit and lets
 * the renderer read the solution without allocating.
 *
 * Index helpers are all `(y, z, x)` ordered to match the source's
 * `solution[y][z][x]` nesting, so ported formulas stay recognisable.
 */
export class CubePuzzle {
  readonly id: string;
  readonly name: string;

  /** Extents: `w` along x, `h` along y (height, bottom-up), `d` along z. */
  readonly w: number;
  readonly h: number;
  readonly d: number;

  /** The hidden shape, 1 = cube, 0 = air. Laid out as `solution[y][z][x]`. */
  readonly solution: Uint8Array;

  /** Number of cubes in the hidden shape. */
  readonly totalSolid: number;

  /** Clue counts, one per line, indexed by the axis that varies. */
  private readonly vClues: Uint8Array; // (z, x) -> count over y: length d*w
  private readonly xClues: Uint8Array; // (y, z) -> count over x: length h*d
  private readonly zClues: Uint8Array; // (y, x) -> count over z: length h*w

  constructor(def: PuzzleDefinition) {
    const { layers } = def;
    if (!layers || layers.length === 0) {
      throw new Error(`puzzle "${def.name}" has no layers`);
    }

    this.id = def.id;
    this.name = def.name;
    this.h = layers.length;
    this.d = layers[0].length;
    this.w = layers[0][0]?.length ?? 0;
    if (this.w === 0 || this.d === 0) {
      throw new Error(`puzzle "${def.name}" has an empty layer`);
    }

    this.solution = new Uint8Array(this.w * this.h * this.d);
    let totalSolid = 0;
    for (let y = 0; y < this.h; y++) {
      const layer = layers[y];
      if (layer.length !== this.d) {
        throw new Error(
          `puzzle "${def.name}": layer ${y} has ${layer.length} rows, expected ${this.d}`,
        );
      }
      for (let z = 0; z < this.d; z++) {
        const row = layer[z];
        if (row.length !== this.w) {
          throw new Error(
            `puzzle "${def.name}": layer ${y} row ${z} is ${row.length} wide, expected ${this.w}`,
          );
        }
        for (let x = 0; x < this.w; x++) {
          if (row[x] === '#') {
            this.solution[this.index(x, y, z)] = 1;
            totalSolid++;
          }
        }
      }
    }
    this.totalSolid = totalSolid;

    // One pass fills all three clue families; equal to the source's three
    // separate counting loops.
    this.vClues = new Uint8Array(this.d * this.w);
    this.xClues = new Uint8Array(this.h * this.d);
    this.zClues = new Uint8Array(this.h * this.w);
    for (let y = 0; y < this.h; y++) {
      for (let z = 0; z < this.d; z++) {
        for (let x = 0; x < this.w; x++) {
          if (this.solution[this.index(x, y, z)] === 0) continue;
          this.vClues[z * this.w + x]++;
          this.xClues[y * this.d + z]++;
          this.zClues[y * this.w + x]++;
        }
      }
    }
  }

  /** Flat array index for a cell, matching the source's `[y][z][x]` nesting. */
  index(x: number, y: number, z: number): number {
    return (y * this.d + z) * this.w + x;
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.w && y < this.h && z < this.d;
  }

  /** True if the cell belongs to the hidden shape. Out of bounds is false. */
  isSolid(x: number, y: number, z: number): boolean {
    return this.inBounds(x, y, z) && this.solution[this.index(x, y, z)] === 1;
  }

  /** Cubes in the vertical line through (x, *, z). */
  clueV(x: number, z: number): number {
    return this.vClues[z * this.w + x] ?? 0;
  }

  /** Cubes in the x-axis line through (*, y, z). */
  clueX(y: number, z: number): number {
    return this.xClues[y * this.d + z] ?? 0;
  }

  /** Cubes in the z-axis line through (x, y, *). */
  clueZ(x: number, y: number): number {
    return this.zClues[y * this.w + x] ?? 0;
  }

  /** The clue for one line, given its axis. */
  clue(axis: 'v' | 'x' | 'z', a: number, b: number): number {
    if (axis === 'v') return this.clueV(a, b);
    if (axis === 'x') return this.clueX(a, b);
    return this.clueZ(a, b);
  }

  /** Total cells in the block — how many the player starts with. */
  get cellCount(): number {
    return this.w * this.h * this.d;
  }

  /** Builds from the JSON disk format, checking the declared size agrees. */
  static fromJson(json: PuzzleJson): CubePuzzle {
    const puzzle = new CubePuzzle(json);
    const { w, h, d } = json.size;
    if (puzzle.w !== w || puzzle.h !== h || puzzle.d !== d) {
      throw new Error(
        `puzzle "${json.id}": size claims ${w}x${h}x${d} but layers are ` +
          `${puzzle.w}x${puzzle.h}x${puzzle.d}`,
      );
    }
    return puzzle;
  }
}

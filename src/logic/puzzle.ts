import type { PuzzleDefinition, PuzzleJson } from './types';

/**
 * Run lengths of the cubes in one line, in the order they are read: a line of
 * `#..#` is `[1, 1]`, and `##.#` is `[2, 1]`.
 *
 * This is the ordinary nonogram clue. A run pattern says strictly more than the
 * total does — `[1, 1]` in a five-cube line fixes where both cubes can be, which
 * a total of 2 does not.
 */
export function runsOf(values: readonly number[]): number[] {
  const runs: number[] = [];
  let run = 0;
  for (const value of values) {
    if (value > 0) run++;
    else if (run > 0) {
      runs.push(run);
      run = 0;
    }
  }
  if (run > 0) runs.push(run);
  return runs;
}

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

  /** The same lines as run patterns, for the nonogram-style clue. */
  private readonly vRuns: number[][]; // (z, x)
  private readonly xRuns: number[][]; // (y, z)
  private readonly zRuns: number[][]; // (y, x)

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

    // Run patterns, read along each line's own axis in index order. A face on the
    // far end of a line sees them reversed; `faces.ts` does that flip, so the
    // patterns stay canonical here.
    const line = (count: number, at: (i: number) => number) => {
      const values: number[] = [];
      for (let i = 0; i < count; i++) values.push(at(i));
      return runsOf(values);
    };

    this.vRuns = [];
    for (let z = 0; z < this.d; z++) {
      for (let x = 0; x < this.w; x++) {
        this.vRuns[z * this.w + x] = line(this.h, (y) => this.solution[this.index(x, y, z)]);
      }
    }
    this.xRuns = [];
    for (let y = 0; y < this.h; y++) {
      for (let z = 0; z < this.d; z++) {
        this.xRuns[y * this.d + z] = line(this.w, (x) => this.solution[this.index(x, y, z)]);
      }
    }
    this.zRuns = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        this.zRuns[y * this.w + x] = line(this.d, (z) => this.solution[this.index(x, y, z)]);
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

  /** Run lengths of the vertical line through (x, *, z), bottom to top. */
  runsV(x: number, z: number): readonly number[] {
    return this.vRuns[z * this.w + x] ?? [];
  }

  /** Run lengths of the x-axis line through (*, y, z), low x to high x. */
  runsX(y: number, z: number): readonly number[] {
    return this.xRuns[y * this.d + z] ?? [];
  }

  /** Run lengths of the z-axis line through (x, y, *), low z to high z. */
  runsZ(x: number, y: number): readonly number[] {
    return this.zRuns[y * this.w + x] ?? [];
  }

  /** The run pattern for one line, given its axis. */
  runs(axis: 'v' | 'x' | 'z', a: number, b: number): readonly number[] {
    if (axis === 'v') return this.runsV(a, b);
    if (axis === 'x') return this.runsX(a, b);
    return this.runsZ(a, b);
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

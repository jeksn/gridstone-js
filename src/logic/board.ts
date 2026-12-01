import type { CellPos, CellState, LineAxis } from './types';
import type { CubePuzzle } from './puzzle';

/**
 * The player's block: which cubes are still present, and which carry a brush
 * "keep" note.
 *
 * Port of `CubeBoard` from `src/cube.lua`. Every method keeps the original's
 * semantics, including the out-of-bounds behaviour (`get` reads as absent,
 * `set` is a no-op) that the line helpers rely on.
 */
export class CubeBoard {
  readonly puzzle: CubePuzzle;

  /** 1 = cube still present, 0 = chiseled away. Starts completely solid. */
  readonly marks: Uint8Array;

  /** 1 = brush note ("keep this one"). Purely a note; does not protect a cube. */
  readonly paint: Uint8Array;

  /** How many cubes are still standing. */
  remaining: number;

  constructor(puzzle: CubePuzzle) {
    this.puzzle = puzzle;
    this.marks = new Uint8Array(puzzle.cellCount).fill(1);
    this.paint = new Uint8Array(puzzle.cellCount);
    this.remaining = puzzle.cellCount;
  }

  get(x: number, y: number, z: number): CellState {
    if (!this.puzzle.inBounds(x, y, z)) return 0;
    return this.marks[this.puzzle.index(x, y, z)] === 1 ? 1 : 0;
  }

  isPresent(x: number, y: number, z: number): boolean {
    return this.get(x, y, z) === 1;
  }

  set(x: number, y: number, z: number, value: CellState): void {
    if (!this.puzzle.inBounds(x, y, z)) return;
    const i = this.puzzle.index(x, y, z);
    const was = this.marks[i];
    this.marks[i] = value === 1 ? 1 : 0;
    this.remaining += this.marks[i] - was;
  }

  isPainted(x: number, y: number, z: number): boolean {
    if (!this.puzzle.inBounds(x, y, z)) return false;
    return this.paint[this.puzzle.index(x, y, z)] === 1;
  }

  setPainted(x: number, y: number, z: number, value: boolean): void {
    if (!this.puzzle.inBounds(x, y, z)) return;
    this.paint[this.puzzle.index(x, y, z)] = value ? 1 : 0;
  }

  /**
   * True if chiseling this cube would destroy part of the hidden shape.
   * Out-of-bounds reads as "safe", matching the original.
   */
  isWrongChisel(x: number, y: number, z: number): boolean {
    if (!this.puzzle.inBounds(x, y, z)) return false;
    return this.puzzle.solution[this.puzzle.index(x, y, z)] === 1;
  }

  /**
   * Cubes still present in one line.
   *
   * Axis addressing follows the source exactly:
   *   'v': a = x, b = z (count over y)
   *   'x': a = y, b = z (count over x)
   *   'z': a = y, b = x (count over z)
   */
  countLine(axis: LineAxis, a: number, b: number): number {
    const { w, h, d } = this.puzzle;
    let n = 0;
    if (axis === 'v') {
      for (let y = 0; y < h; y++) n += this.get(a, y, b) > 0 ? 1 : 0;
    } else if (axis === 'x') {
      for (let x = 0; x < w; x++) n += this.get(x, a, b) > 0 ? 1 : 0;
    } else {
      for (let z = 0; z < d; z++) n += this.get(b, a, z) > 0 ? 1 : 0;
    }
    return n;
  }

  /**
   * Chisels one line down to its solution silhouette and returns the cubes it
   * broke. This is the "hint" move in the original; kept here so the logic
   * layer owns the whole rule set.
   */
  applySolutionLine(axis: LineAxis, a: number, b: number): CellPos[] {
    const { w, h, d } = this.puzzle;
    const broken: CellPos[] = [];

    const sync = (x: number, y: number, z: number, want: CellState) => {
      if (this.get(x, y, z) !== want) {
        this.set(x, y, z, want);
        this.setPainted(x, y, z, false);
        broken.push({ x, y, z });
      }
    };

    if (axis === 'v') {
      for (let y = 0; y < h; y++) sync(a, y, b, this.puzzle.isSolid(a, y, b) ? 1 : 0);
    } else if (axis === 'x') {
      for (let x = 0; x < w; x++) sync(x, a, b, this.puzzle.isSolid(x, a, b) ? 1 : 0);
    } else {
      for (let z = 0; z < d; z++) sync(b, a, z, this.puzzle.isSolid(b, a, z) ? 1 : 0);
    }
    return broken;
  }

  /**
   * After breaking `broken`, paint any line that just became satisfied
   * (remaining cubes == clue): every cube left in such a line must belong to
   * the shape, so the deduction becomes a visible note.
   *
   * Only lines through the broken cubes are considered, so trivially satisfied
   * lines never spoil the shape at the start. Returns how many cubes it painted.
   */
  autoPaintLinesFor(broken: readonly CellPos[]): number {
    const { w, h, d } = this.puzzle;
    let painted = 0;

    const paintLine = (axis: LineAxis, a: number, b: number) => {
      const clue = axis === 'v' ? this.puzzle.clueV(a, b)
        : axis === 'x' ? this.puzzle.clueX(a, b)
        : this.puzzle.clueZ(b, a);
      if (this.countLine(axis, a, b) !== clue) return;

      const visit = (x: number, y: number, z: number) => {
        if (this.get(x, y, z) > 0 && !this.isPainted(x, y, z)) {
          this.setPainted(x, y, z, true);
          painted++;
        }
      };
      if (axis === 'v') {
        for (let y = 0; y < h; y++) visit(a, y, b);
      } else if (axis === 'x') {
        for (let x = 0; x < w; x++) visit(x, a, b);
      } else {
        for (let z = 0; z < d; z++) visit(b, a, z);
      }
    };

    for (const c of broken) {
      paintLine('v', c.x, c.z);
      paintLine('x', c.y, c.z);
      paintLine('z', c.y, c.x);
    }
    return painted;
  }

  /** Solved when the remaining cubes are exactly the hidden shape. */
  isSolved(): boolean {
    const { solution, cellCount } = this.puzzle;
    for (let i = 0; i < cellCount; i++) {
      if (this.marks[i] !== solution[i]) return false;
    }
    return true;
  }

  /** Convenience for the renderer: every present cell, in stable order. */
  presentCells(): CellPos[] {
    const { w, h, d } = this.puzzle;
    const cells: CellPos[] = [];
    for (let y = 0; y < h; y++) {
      for (let z = 0; z < d; z++) {
        for (let x = 0; x < w; x++) {
          if (this.marks[this.puzzle.index(x, y, z)] === 1) cells.push({ x, y, z });
        }
      }
    }
    return cells;
  }
}

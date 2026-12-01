import { CubeBoard } from './board';
import { CubePuzzle } from './puzzle';
import type { CellPos, GameStatus, Tool } from './types';

/** What one player action did, so the presentation layer can react. */
export interface ActionResult {
  /** The action was accepted (in bounds, on a standing cube, game still live). */
  ok: boolean;
  /** Chisel only: the cube was part of the hidden shape and strict rules applied. */
  wrong: boolean;
  /** The cell the action targeted. */
  cell: CellPos;
  /** Cubes auto-painted by deduction as a result of this action. */
  autoPainted: number;
  /** A life was taken. */
  lostLife: boolean;
  /** The puzzle was completed by this action. */
  solved: boolean;
}

/**
 * The carve ruleset: one block, two tools, three lives.
 *
 * Port of the Carve mode's move handling from `main.lua` (`applyChisel`,
 * `applyBrush`, `loseLife`). It owns every rule decision and knows nothing
 * about rendering, input devices or timing.
 *
 * Differences from the original, both deliberate:
 * - The original spent one life per *drag stroke*; here one interaction is one
 *   action, so a life per rejected chisel is the same rule.
 * - The hint/energy economy is not ported (it is content economy, not rules).
 */
export class CarveGame {
  readonly puzzle: CubePuzzle;
  board: CubeBoard;

  /** `strict` rejects wrong chisels instead of letting them through. */
  strict: boolean;
  readonly maxLives: number;

  lives: number;
  status: GameStatus;
  tool: Tool;

  /** Accepted player actions this run. */
  moves = 0;

  constructor(
    puzzle: CubePuzzle,
    options: { strict?: boolean; maxLives?: number; tool?: Tool } = {},
  ) {
    this.puzzle = puzzle;
    this.strict = options.strict ?? true;
    this.maxLives = options.maxLives ?? 3;
    this.board = new CubeBoard(puzzle);
    this.lives = this.maxLives;
    this.status = 'playing';
    this.tool = options.tool ?? 'chisel';
  }

  /** Cubes still to chisel before the shape is revealed. */
  get cubesToChisel(): number {
    return this.board.remaining - this.puzzle.totalSolid;
  }

  /** How many cubes have been chiseled so far. */
  get chiseled(): number {
    return this.puzzle.cellCount - this.board.remaining;
  }

  get toolLabel(): string {
    return this.tool === 'chisel' ? 'Chisel' : 'Brush';
  }

  /** Restart the same puzzle. The chosen tool is kept. */
  reset(options: { strict?: boolean } = {}): void {
    this.board = new CubeBoard(this.puzzle);
    this.lives = this.maxLives;
    this.status = 'playing';
    this.moves = 0;
    if (options.strict !== undefined) this.strict = options.strict;
  }

  setTool(tool: Tool): void {
    this.tool = tool;
  }

  toggleTool(): Tool {
    this.tool = this.tool === 'chisel' ? 'brush' : 'chisel';
    return this.tool;
  }

  /**
   * Break a cube away. Under strict rules a cube in the hidden shape is
   * refused and costs a life; otherwise it is removed, which can complete
   * lines (auto-paint) and finish the puzzle.
   */
  chisel(x: number, y: number, z: number): ActionResult {
    const cell = { x, y, z };
    const miss: ActionResult = {
      ok: false, wrong: false, cell, autoPainted: 0, lostLife: false, solved: false,
    };
    if (this.status !== 'playing') return miss;
    if (!this.board.isPresent(x, y, z)) return miss;

    if (this.strict && this.board.isWrongChisel(x, y, z)) {
      this.lives = Math.max(0, this.lives - 1);
      if (this.lives === 0) this.status = 'lost';
      return { ...miss, ok: true, wrong: true, lostLife: true };
    }

    this.board.set(x, y, z, 0);
    this.board.setPainted(x, y, z, false);
    this.moves++;

    const autoPainted = this.board.autoPaintLinesFor([cell]);
    const solved = this.board.isSolved();
    if (solved) this.status = 'won';

    return { ...miss, ok: true, autoPainted, solved };
  }

  /**
   * Brush a "keep" note onto a standing cube. `value` defaults to toggling the
   * cube's current note, which is what a plain brush click should do.
   */
  brush(x: number, y: number, z: number, value?: boolean): ActionResult {
    const cell = { x, y, z };
    const miss: ActionResult = {
      ok: false, wrong: false, cell, autoPainted: 0, lostLife: false, solved: false,
    };
    if (this.status !== 'playing') return miss;
    if (!this.board.isPresent(x, y, z)) return miss;

    const next = value ?? !this.board.isPainted(x, y, z);
    this.board.setPainted(x, y, z, next);
    this.moves++;
    return { ...miss, ok: true };
  }

  /** Dispatch an action through the currently selected tool. */
  useTool(x: number, y: number, z: number): ActionResult {
    return this.tool === 'chisel' ? this.chisel(x, y, z) : this.brush(x, y, z);
  }
}

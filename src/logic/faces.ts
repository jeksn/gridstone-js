import type { CubeBoard } from './board';
import type { CubePuzzle } from './puzzle';

/** Which way a cube face points, in world/grid axes. */
export type FaceDir = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

export const FACE_DIRS: readonly FaceDir[] = ['+x', '-x', '+y', '-y', '+z', '-z'];

/** One face of one standing cube that the player can actually see. */
export interface ExposedFace {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly dir: FaceDir;
  /**
   * The clue printed on this face: how many cubes of the hidden shape lie in
   * the line running *into* the block from this face. That is the Picross 3D
   * rule — a number on a face counts the row behind it.
   */
  readonly clue: number;
  /**
   * Cubes still standing in that line, itself included. Equals `clue` exactly
   * when the line is solved: everything left in it must belong to the shape.
   * The renderer uses that to fade a number that has nothing left to say.
   */
  readonly remaining: number;
  /**
   * The line's run pattern, ordered as it is read from *this* face: nearest cube
   * first. Run clues are directional, so the two ends of one line carry the same
   * pattern in opposite order — `[1, 2]` at one end is `[2, 1]` at the other.
   */
  readonly runs: readonly number[];
  /**
   * `remaining === clue`, and the line has actually been shortened: the player
   * has carved it down to its answer, so every cube still in it is a keeper.
   * A line that was never carved is never "settled", even when its clue covers
   * the whole line — there would be nothing to show for it yet.
   */
  readonly settled: boolean;
}

const NEIGHBOUR: Record<FaceDir, readonly [number, number, number]> = {
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
};

/** The clue belonging to the line perpendicular to a face. */
export function clueForFace(
  puzzle: CubePuzzle,
  x: number,
  y: number,
  z: number,
  dir: FaceDir,
): number {
  switch (dir) {
    case '+x':
    case '-x':
      return puzzle.clueX(y, z);
    case '+y':
    case '-y':
      return puzzle.clueV(x, z);
    case '+z':
    case '-z':
      return puzzle.clueZ(x, y);
  }
}

/** How long the line behind a face is, in cubes. */
export function lineLength(puzzle: { w: number; h: number; d: number }, dir: FaceDir): number {  switch (dir) {
    case '+x':
    case '-x':
      return puzzle.w;
    case '+y':
    case '-y':
      return puzzle.h;
    case '+z':
    case '-z':
      return puzzle.d;
  }
}

/** How many cubes are still standing in the line behind a face. */
export function remainingForFace(
  board: CubeBoard,
  x: number,
  y: number,
  z: number,
  dir: FaceDir,
): number {
  switch (dir) {
    case '+x':
    case '-x':
      return board.countLine('x', y, z);
    case '+y':
    case '-y':
      return board.countLine('v', x, z);
    case '+z':
    case '-z':
      return board.countLine('z', y, x);
  }
}

/**
 * The run pattern of the line behind a face, read from that face inwards.
 *
 * A pattern is directional: seen from the +x end of a line, `1 2` is `2 1`. The
 * puzzle stores one canonical order per axis, so the far-end faces flip it.
 */
export function runsForFace(
  puzzle: CubePuzzle,
  x: number,
  y: number,
  z: number,
  dir: FaceDir,
): readonly number[] {
  switch (dir) {
    case '-x':
      return puzzle.runsX(y, z);
    case '+x':
      return [...puzzle.runsX(y, z)].reverse();
    case '-y':
      return puzzle.runsV(x, z);
    case '+y':
      return [...puzzle.runsV(x, z)].reverse();
    case '-z':
      return puzzle.runsZ(x, y);
    case '+z':
      return [...puzzle.runsZ(x, y)].reverse();
  }
}

/**
 * Every face of every *visible* standing cube whose neighbour is absent or
 * hidden, i.e. every face the player can see and therefore needs a number on.
 *
 * `isVisible` is the slice filter: a cube hidden by a cut plane makes its
 * neighbour's face visible, exactly as if the cube in front had been chiselled
 * away. The clue stays the full line clue, because the hidden cubes still exist
 * in the puzzle — this is a view through the block, not a change to the rules.
 *
 * A solid block exposes only its six outer sides; carving or slicing opens up
 * more. This is a pure query over the board, so it is unit tested without a
 * renderer.
 *
 * Order is deterministic (y, z, x, then face direction) so a renderer can rebuild
 * instance buffers cheaply and stably.
 */
export function exposedFaces(
  board: CubeBoard,
  isVisible?: (x: number, y: number, z: number) => boolean,
): ExposedFace[] {
  const { puzzle } = board;
  const faces: ExposedFace[] = [];
  const shown = (x: number, y: number, z: number): boolean =>
    board.isPresent(x, y, z) && (!isVisible || isVisible(x, y, z));

  for (let y = 0; y < puzzle.h; y++) {
    for (let z = 0; z < puzzle.d; z++) {
      for (let x = 0; x < puzzle.w; x++) {
        if (!shown(x, y, z)) continue;
        for (const dir of FACE_DIRS) {
          const [dx, dy, dz] = NEIGHBOUR[dir];
          // An absent or hidden neighbour leaves this face visible. Out of
          // bounds reads as "no neighbour", which is also visible.
          if (shown(x + dx, y + dy, z + dz)) continue;
          const clue = clueForFace(puzzle, x, y, z, dir);
          const remaining = remainingForFace(board, x, y, z, dir);
          faces.push({
            x,
            y,
            z,
            dir,
            clue,
            remaining,
            runs: runsForFace(puzzle, x, y, z, dir),
            // Only a line the player has shortened can be settled: a full line
            // whose clue covers all of it has nothing to report yet.
            settled: remaining === clue && remaining < lineLength(puzzle, dir),
          });
        }
      }
    }
  }

  return faces;
}

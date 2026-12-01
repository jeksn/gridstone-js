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

/**
 * Every face of every standing cube that has no neighbour, i.e. every face the
 * player can see and therefore needs a number on.
 *
 * A solid block exposes only its six outer sides; carving opens up more. This is
 * a pure query over the board, so it is unit tested without a renderer.
 *
 * Order is deterministic (y, z, x, then face direction) so a renderer can rebuild
 * instance buffers cheaply and stably.
 */
export function exposedFaces(board: CubeBoard): ExposedFace[] {
  const { puzzle } = board;
  const faces: ExposedFace[] = [];

  for (let y = 0; y < puzzle.h; y++) {
    for (let z = 0; z < puzzle.d; z++) {
      for (let x = 0; x < puzzle.w; x++) {
        if (!board.isPresent(x, y, z)) continue;
        for (const dir of FACE_DIRS) {
          const [dx, dy, dz] = NEIGHBOUR[dir];
          // Out of bounds reads as "no neighbour", which is a visible face.
          if (board.isPresent(x + dx, y + dy, z + dz)) continue;
          faces.push({ x, y, z, dir, clue: clueForFace(puzzle, x, y, z, dir) });
        }
      }
    }
  }

  return faces;
}

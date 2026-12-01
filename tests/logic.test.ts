import { describe, expect, it } from 'vitest';
import { CubePuzzle } from '../src/logic/puzzle';
import { CubeBoard } from '../src/logic/board';
import { CarveGame } from '../src/logic/game';
import type { PuzzleDefinition, PuzzleJson } from '../src/logic/types';
import { exposedFaces, type FaceDir } from '../src/logic/faces';

/*
 * These tests port `tests/run.lua`'s 3D section from the LÖVE original, keeping
 * its fixture ("Probe") and its assertions so the port is pinned to the same
 * behaviour rather than to my reading of it. Everything here runs without a
 * browser or a renderer.
 */

// The same fixture the Lua suite uses: 3x3x3-ish, 3 wide x 3 deep x 2 high.
const probe = new CubePuzzle({
  id: 'probe',
  name: 'Probe',
  layers: [
    ['##.', '.#.', '...'],
    ['#..', '...', '...'],
  ],
});

/** All shipped puzzle JSON, so tests can check the real data files too. */
const shipped = Object.entries(
  import.meta.glob<PuzzleJson>('../src/puzzles/data/*.json', { eager: true, import: 'default' }),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([path, json]) => ({ path, json }));

describe('CubePuzzle', () => {
  it('reads dimensions from the layer block', () => {
    expect([probe.w, probe.h, probe.d]).toEqual([3, 2, 3]);
  });

  it('computes clue counts per axis', () => {
    // Matches: cp1.vClues[1][1] == 2, xClues[1][1] == 2, zClues[1][1] == 1.
    expect(probe.clueV(0, 0)).toBe(2);
    expect(probe.clueX(0, 0)).toBe(2);
    expect(probe.clueZ(0, 0)).toBe(1);
  });

  it('exposes the hidden shape', () => {
    expect(probe.isSolid(0, 0, 0)).toBe(true);
    expect(probe.isSolid(1, 0, 0)).toBe(true);
    expect(probe.isSolid(2, 0, 0)).toBe(false);
    expect(probe.isSolid(0, 1, 0)).toBe(true);
    expect(probe.isSolid(1, 1, 0)).toBe(false);
    // Out of bounds reads as air rather than throwing.
    expect(probe.isSolid(-1, 0, 0)).toBe(false);
    expect(probe.isSolid(3, 0, 0)).toBe(false);
  });

  it('counts the cubes in the shape', () => {
    // y=0 holds "##." + ".#." = 3 cubes, y=1 holds "#.." = 1 more.
    expect(probe.totalSolid).toBe(4);
    expect(probe.cellCount).toBe(18);
  });

  it('indexes cells in [y][z][x] order like the source', () => {
    expect(probe.index(0, 0, 0)).toBe(0);
    expect(probe.index(1, 0, 0)).toBe(1);
    expect(probe.index(0, 0, 1)).toBe(3);
    expect(probe.index(0, 1, 0)).toBe(9);
  });

  it('rejects malformed layers', () => {
    const ragged: PuzzleDefinition = { id: 'x', name: 'Ragged', layers: [['##', '#']] };
    expect(() => new CubePuzzle(ragged)).toThrow(/equal|wide/);
    expect(() => new CubePuzzle({ id: 'e', name: 'Empty', layers: [] })).toThrow(/no layers/);
  });
});

describe('CubeBoard', () => {
  it('starts completely solid and unsolved', () => {
    const board = new CubeBoard(probe);
    expect(board.get(2, 1, 2)).toBe(1);
    expect(board.remaining).toBe(probe.cellCount);
    expect(board.isSolved()).toBe(false);
  });

  it('flags chisels that would hit the shape', () => {
    const board = new CubeBoard(probe);
    expect(board.isWrongChisel(0, 0, 0)).toBe(true);
    expect(board.isWrongChisel(2, 1, 2)).toBe(false);
    expect(board.isWrongChisel(-1, 0, 0)).toBe(false);
  });

  it('is solved once exactly the shape is left standing', () => {
    const board = new CubeBoard(probe);
    for (let y = 0; y < probe.h; y++) {
      for (let z = 0; z < probe.d; z++) {
        for (let x = 0; x < probe.w; x++) {
          if (!probe.isSolid(x, y, z)) board.set(x, y, z, 0);
        }
      }
    }
    expect(board.isSolved()).toBe(true);
    expect(board.remaining).toBe(probe.totalSolid);
  });

  it('is not solved when a shape cube is missing, even at the right count', () => {
    const board = new CubeBoard(probe);
    for (let y = 0; y < probe.h; y++) {
      for (let z = 0; z < probe.d; z++) {
        for (let x = 0; x < probe.w; x++) {
          if (!probe.isSolid(x, y, z)) board.set(x, y, z, 0);
        }
      }
    }
    expect(board.isSolved()).toBe(true);

    // Trade one shape cube for one blank cube: the count still matches, but
    // the silhouette does not. Win detection must compare cells, not totals.
    board.set(0, 0, 0, 0);
    board.set(2, 1, 2, 1);
    expect(board.remaining).toBe(probe.totalSolid);
    expect(board.isSolved()).toBe(false);
  });

  it('counts the cubes left in a line', () => {
    const board = new CubeBoard(probe);
    expect(board.countLine('v', 0, 0)).toBe(2); // (x=0, z=0) over y
    expect(board.countLine('x', 0, 0)).toBe(3); // (y=0, z=0) over x
    expect(board.countLine('z', 0, 0)).toBe(3); // (y=0, x=0) over z
  });

  it('tracks remaining as cubes are set', () => {
    const board = new CubeBoard(probe);
    board.set(2, 1, 2, 0);
    expect(board.remaining).toBe(probe.cellCount - 1);
    board.set(2, 1, 2, 1);
    expect(board.remaining).toBe(probe.cellCount);
    // Out-of-bounds writes are ignored rather than corrupting the count.
    board.set(9, 9, 9, 0);
    expect(board.remaining).toBe(probe.cellCount);
  });

  it('chisels a line down to its solution silhouette', () => {
    const board = new CubeBoard(probe);
    const broken = board.applySolutionLine('x', 0, 0); // y=0, z=0 across x
    for (let x = 0; x < probe.w; x++) {
      expect(board.get(x, 0, 0)).toBe(probe.isSolid(x, 0, 0) ? 1 : 0);
    }
    expect(board.countLine('x', 0, 0)).toBe(2);
    expect(broken).toHaveLength(1); // only x=2 was standing and should not be
  });

  it('brushes keep-notes on and off', () => {
    const board = new CubeBoard(probe);
    expect(board.isPainted(1, 0, 1)).toBe(false);
    board.setPainted(1, 0, 1, true);
    expect(board.isPainted(1, 0, 1)).toBe(true);
    board.setPainted(1, 0, 1, false);
    expect(board.isPainted(1, 0, 1)).toBe(false);
    // A fresh solid block carries no notes.
    expect(new CubeBoard(probe).isPainted(0, 0, 0)).toBe(false);
  });
});

describe('CubeBoard auto-paint', () => {
  it('paints the cubes of a line a break has just satisfied', () => {
    const board = new CubeBoard(probe);
    board.set(2, 0, 0, 0); // a blank cube; completes the x-line at y=0, z=0
    const painted = board.autoPaintLinesFor([{ x: 2, y: 0, z: 0 }]);
    expect(painted).toBe(2);
    expect(board.isPainted(0, 0, 0)).toBe(true);
    expect(board.isPainted(1, 0, 0)).toBe(true);
    // Lines that are not satisfied stay untouched.
    expect(board.isPainted(1, 0, 1)).toBe(false);
  });

  it('is idempotent', () => {
    const board = new CubeBoard(probe);
    board.set(2, 0, 0, 0);
    board.autoPaintLinesFor([{ x: 2, y: 0, z: 0 }]);
    expect(board.autoPaintLinesFor([{ x: 2, y: 0, z: 0 }])).toBe(0);
  });

  it('never spoils the shape at the start', () => {
    // A solid block has no satisfied lines inside a strict subset puzzle, so
    // painting is driven only by lines the player actually opened.
    const board = new CubeBoard(probe);
    expect(board.autoPaintLinesFor([])).toBe(0);
  });
});

describe('CarveGame rules', () => {
  it('starts solid with full lives and the chisel selected', () => {
    const game = new CarveGame(probe);
    expect(game.status).toBe('playing');
    expect(game.lives).toBe(3);
    expect(game.tool).toBe('chisel');
    expect(game.cubesToChisel).toBe(probe.cellCount - probe.totalSolid);
    expect(game.chiseled).toBe(0);
  });

  it('breaks a blank cube and counts progress', () => {
    const game = new CarveGame(probe);
    const result = game.chisel(2, 1, 2);
    expect(result.ok).toBe(true);
    expect(result.wrong).toBe(false);
    expect(game.board.isPresent(2, 1, 2)).toBe(false);
    expect(game.chiseled).toBe(1);
    expect(game.moves).toBe(1);
  });

  it('refuses a shape cube under strict rules and costs a life', () => {
    const game = new CarveGame(probe, { strict: true });
    const result = game.chisel(0, 0, 0);
    expect(result.ok).toBe(true);
    expect(result.wrong).toBe(true);
    expect(result.lostLife).toBe(true);
    expect(game.lives).toBe(2);
    expect(game.board.isPresent(0, 0, 0)).toBe(true); // still standing
    expect(game.status).toBe('playing');
  });

  it('runs out of lives after three rejections', () => {
    const game = new CarveGame(probe, { strict: true, maxLives: 3 });
    game.chisel(0, 0, 0);
    game.chisel(1, 0, 0);
    expect(game.status).toBe('playing');
    const last = game.chisel(0, 1, 0);
    expect(last.lostLife).toBe(true);
    expect(game.lives).toBe(0);
    expect(game.status).toBe('lost');
    // A finished game accepts no further actions.
    expect(game.chisel(2, 1, 2).ok).toBe(false);
  });

  it('lets wrong chisels through when not strict', () => {
    const game = new CarveGame(probe, { strict: false });
    const result = game.chisel(0, 0, 0);
    expect(result.wrong).toBe(false);
    expect(game.lives).toBe(3);
    expect(game.board.isPresent(0, 0, 0)).toBe(false);
  });

  it('auto-paints and wins when the shape is fully carved', () => {
    const game = new CarveGame(probe, { strict: true });
    let solved = false;
    for (let y = 0; y < probe.h; y++) {
      for (let z = 0; z < probe.d; z++) {
        for (let x = 0; x < probe.w; x++) {
          if (probe.isSolid(x, y, z)) continue;
          const result = game.chisel(x, y, z);
          if (result.solved) solved = true;
        }
      }
    }
    expect(solved).toBe(true);
    expect(game.status).toBe('won');
    expect(game.cubesToChisel).toBe(0);
    expect(game.lives).toBe(3); // never punished for correct play

    // The completed lines left the shape's cubes painted as a reveal.
    expect(game.board.isPainted(0, 0, 0)).toBe(true);
  });

  it('brushes notes onto standing cubes only', () => {
    const game = new CarveGame(probe);
    game.setTool('brush');
    expect(game.brush(0, 0, 0).ok).toBe(true);
    expect(game.board.isPainted(0, 0, 0)).toBe(true);
    // Toggling is the default.
    game.brush(0, 0, 0);
    expect(game.board.isPainted(0, 0, 0)).toBe(false);

    // A removed cube cannot be brushed.
    game.setTool('chisel');
    game.chisel(2, 1, 2);
    game.setTool('brush');
    expect(game.brush(2, 1, 2).ok).toBe(false);
  });

  it('routes actions through the selected tool', () => {
    const game = new CarveGame(probe);
    expect(game.toggleTool()).toBe('brush');
    game.useTool(2, 1, 2);
    expect(game.board.isPainted(2, 1, 2)).toBe(true);
    expect(game.board.isPresent(2, 1, 2)).toBe(true);
    expect(game.toggleTool()).toBe('chisel');
    game.useTool(2, 1, 2);
    expect(game.board.isPresent(2, 1, 2)).toBe(false);
  });

  it('resets back to a solid block', () => {
    const game = new CarveGame(probe);
    game.chisel(2, 1, 2);
    game.reset();
    expect(game.board.remaining).toBe(probe.cellCount);
    expect(game.status).toBe('playing');
    expect(game.moves).toBe(0);
    expect(game.lives).toBe(3);
  });

  it('ignores actions outside the grid', () => {
    const game = new CarveGame(probe);
    expect(game.chisel(-1, 0, 0).ok).toBe(false);
    expect(game.chisel(99, 0, 0).ok).toBe(false);
    expect(game.moves).toBe(0);
  });
});

describe('shipped puzzles', () => {
  it('finds the exported JSON files', () => {
    expect(shipped.length).toBeGreaterThanOrEqual(6);
  });

  it('agrees across axes on every puzzle', () => {
    // Ported from the Lua suite: the three clue families must sum to the same
    // total, which is the number of cubes in the shape.
    for (const { path, json } of shipped) {
      const puzzle = CubePuzzle.fromJson(json);
      let v = 0, x = 0, z = 0;
      for (let zi = 0; zi < puzzle.d; zi++) {
        for (let xi = 0; xi < puzzle.w; xi++) v += puzzle.clueV(xi, zi);
      }
      for (let y = 0; y < puzzle.h; y++) {
        for (let zi = 0; zi < puzzle.d; zi++) x += puzzle.clueX(y, zi);
        for (let xi = 0; xi < puzzle.w; xi++) z += puzzle.clueZ(xi, y);
      }
      expect(v, path).toBe(x);
      expect(x, path).toBe(z);
      expect(v, path).toBe(puzzle.totalSolid);
      expect(v, path).toBeGreaterThan(0);
    }
  });

  it('declares matching sizes and named puzzles', () => {
    for (const { path, json } of shipped) {
      const puzzle = CubePuzzle.fromJson(json);
      expect(puzzle.name, path).not.toBe('');
      expect(puzzle.totalSolid, path).toBeLessThan(puzzle.cellCount);
      expect(puzzle.totalSolid, path).toBeGreaterThan(0);
    }
  });
});

describe('exposed faces (the numbers on the block)', () => {
  // The probe fixture is 3 wide x 2 high x 3 deep, solid on all sides, so a
  // fresh board shows only the six outer shells.
  const shellArea = (p: { w: number; h: number; d: number }) =>
    2 * (p.w * p.h + p.w * p.d + p.h * p.d);

  it('covers exactly the outer shell of a solid block', () => {
    const board = new CubeBoard(probe);
    const faces = exposedFaces(board);
    expect(faces).toHaveLength(shellArea(probe));
    // Nothing inside a 3x3 footprint is buried, but each face is unique.
    const keys = new Set(faces.map((f) => `${f.x},${f.y},${f.z},${f.dir}`));
    expect(keys.size).toBe(faces.length);
  });

  it('prints the clue of the line running into each face', () => {
    const board = new CubeBoard(probe);
    const faces = exposedFaces(board);
    const at = (x: number, y: number, z: number, dir: FaceDir) =>
      faces.find((f) => f.x === x && f.y === y && f.z === z && f.dir === dir);

    // Only the outward faces of the corner cube are exposed: -x, -y, -z.
    expect(at(0, 0, 0, '-x')?.clue).toBe(probe.clueX(0, 0));
    expect(at(0, 0, 0, '-y')?.clue).toBe(probe.clueV(0, 0));
    expect(at(0, 0, 0, '-z')?.clue).toBe(probe.clueZ(0, 0));
    // Faces with a neighbour behind them are hidden, so they are not listed.
    expect(at(0, 0, 0, '+x')).toBeUndefined();
    expect(at(0, 0, 0, '+y')).toBeUndefined();

    // Both ends of the same line carry the same number, seen from either side.
    expect(at(2, 0, 0, '+x')?.clue).toBe(at(0, 0, 0, '-x')?.clue);
  });

  it('counts the solution, not the standing cubes', () => {
    // A clue is the number of cubes of the *hidden shape* in the line, so it is
    // fixed even while the board is still entirely solid. Recomputing it
    // straight from the solution keeps the face query honest.
    const board = new CubeBoard(probe);
    const solutionCount = (
      varies: 'x' | 'y' | 'z',
      fixed: readonly [number, number],
    ): number => {
      let n = 0;
      if (varies === 'x') {
        for (let x = 0; x < probe.w; x++) n += probe.isSolid(x, fixed[0], fixed[1]) ? 1 : 0;
      } else if (varies === 'z') {
        for (let z = 0; z < probe.d; z++) n += probe.isSolid(fixed[0], fixed[1], z) ? 1 : 0;
      } else {
        for (let y = 0; y < probe.h; y++) n += probe.isSolid(fixed[0], y, fixed[1]) ? 1 : 0;
      }
      return n;
    };

    for (const face of exposedFaces(board)) {
      const expected =
        face.dir === '+x' || face.dir === '-x'
          ? solutionCount('x', [face.y, face.z])
          : face.dir === '+y' || face.dir === '-y'
            ? solutionCount('y', [face.x, face.z])
            : solutionCount('z', [face.x, face.y]);
      expect(expected).toBe(face.clue);
    }

    // And the two really are different here, so the assertion above has teeth:
    // the (x=0, y=0) line across z holds one shape cube out of three standing.
    const backFace = exposedFaces(board).find(
      (f) => f.x === 0 && f.y === 0 && f.z === 2 && f.dir === '+z',
    );
    expect(backFace?.clue).toBe(1);
    expect(board.countLine('x', 0, 0)).toBe(probe.w);
  });

  it('opens new faces as cubes are chiselled away', () => {
    const board = new CubeBoard(probe);
    const before = exposedFaces(board).length;
    // (1, 0, 1) is interior across x and z but sits on the bottom layer, so it
    // currently shows exactly one face. Its five neighbours each gain one.
    board.set(1, 0, 1, 0);
    const after = exposedFaces(board);
    expect(after.length).toBe(before - 1 + 5);

    for (const [x, y, z, dir] of [
      [0, 0, 1, '+x'],
      [2, 0, 1, '-x'],
      [1, 0, 0, '+z'],
      [1, 0, 2, '-z'],
      [1, 1, 1, '-y'],
    ] as const) {
      expect(
        after.some((f) => f.x === x && f.y === y && f.z === z && f.dir === dir),
        `${dir} face of ${x},${y},${z}`,
      ).toBe(true);
    }
    // The removed cube contributes nothing.
    expect(after.some((f) => f.x === 1 && f.y === 0 && f.z === 1)).toBe(false);
  });

  it('treats out-of-bounds as a visible face', () => {
    const board = new CubeBoard(probe);
    const corner = exposedFaces(board).filter(
      (f) => f.x === 0 && f.y === 0 && f.z === 0,
    );
    // A corner cube exposes three faces: -x, -y, -z.
    expect(corner.map((f) => f.dir).sort()).toEqual(['-x', '-y', '-z']);

    // The whole top layer is visible from above.
    const topFaces = exposedFaces(board).filter((f) => f.y === probe.h - 1 && f.dir === '+y');
    expect(topFaces).toHaveLength(probe.w * probe.d);
  });
});

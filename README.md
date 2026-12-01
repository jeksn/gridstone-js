# Gridstone Carve (three.js)

A Picross 3D-style **carving** puzzle: each level is a solid block of cubes with a
sculpture hidden inside. Every exposed cube face carries a number: how many cubes
of the sculpture lie in the row running into the block from that face. Chisel
away the cubes the numbers prove are empty, until only the sculpture stands.

This is a port of the LÖVE/Lua game *Gridstone*'s 3D mode. The rules and the
puzzle format come from the original; the presentation layer is rebuilt around
three.js rather than translated.

```bash
npm install
npm run dev          # http://localhost:5173
```

## What works today

- Instanced cube grid rendered with a single `InstancedMesh`
- Orbit camera: drag to rotate, wheel/pinch to zoom
- Raycast picking against the live instance list
- Two tools — **chisel** (break) and **brush** (keep note) — with strict rules and
  three lives
- **Clue numbers printed on every exposed cube face**, as Picross 3D does — one
  instanced quad per number, textured procedurally (no font or image files)
- A refused chisel flashes the offending cube red and says why in a notice;
  completed lines report that their cubes were marked
- Win detection, auto-paint of satisfied lines, win/lose overlays
- Seven puzzles loaded from JSON, including a 5×5×5
- Desktop and touch input, responsive layout

## Controls

| Input | Action |
| --- | --- |
| Drag | Rotate the block (never marks anything) |
| Click / tap | Use the selected tool |
| Right click | Use the *other* tool |
| Long press (touch) | Use the *other* tool |
| `X` or the tool button | Swap chisel ↔ brush |
| `R` | Restart the puzzle |
| `N` / `→`, `P` / `←` | Next / previous puzzle |

Drag and mark are deliberately separate gestures: a press that moves more than a
few pixels becomes a camera orbit and is never treated as a click.

## Architecture

The point of the port is a clean split between rules and presentation: the logic
layer is plain TypeScript with no three.js, DOM or browser dependency, so it is
unit tested headlessly and could be driven by a different renderer.

```
src/
  logic/            pure game rules — no rendering, no DOM
    types.ts        shared vocabulary (cells, axes, tools, status)
    puzzle.ts       CubePuzzle: shape + clue counts for all three axes
    board.ts        CubeBoard: marks, brush notes, line counts, win detection
    faces.ts        which cube faces are visible, and the number each carries
    game.ts         CarveGame: tools, lives, strict-move rules, status
  render/           three.js presentation
    Stage.ts        renderer, lights, floor, orbit camera, framing
    BlockView.ts    InstancedMesh block + hover outline + picking
    ClueNumbers.ts  clue numbers on every exposed face (one quad each)
    layout.ts       shared block offset and cube size
    PointerInput.ts press/drag/long-press state machine
  ui/Hud.ts         DOM overlay
  puzzles/data/     generated puzzle JSON
  puzzles/index.ts  catalogue (loaded in filename order)
  app.ts            wires logic + render + HUD together
  main.ts           boot
puzzles/txt/        puzzle sources (the original text format)
tools/
  export-puzzles.mjs  .txt -> JSON exporter with validation
  smoke.mjs           headless browser test of the real UI
  shots.mjs           visual review screenshots
tests/logic.test.ts   headless rules tests
```

Nothing outside `src/logic/` makes a rule decision, and nothing inside it knows
that a renderer exists.

### Coordinates

`x` runs 0..w-1, `y` runs 0..h-1 with **0 at the bottom**, `z` runs 0..d-1. Cells
are addressed as `(x, y, z)`; flat arrays are indexed `(y, z, x)` to match the
original's `solution[y][z][x]` nesting, so the clue formulas port literally.

Clues are named for the axis that *varies*:

| Clue | Line | Address |
| --- | --- | --- |
| `clueV` | vertical, varies `y` | `(x, z)` |
| `clueX` | varies `x` | `(y, z)` |
| `clueZ` | varies `z` | `(x, y)` |

## Puzzles

Puzzle definitions live in `puzzles/txt/` in the original text format — layers
listed bottom to top, blank lines between them, `#` for a cube:

```
name Cup

#####
#####
#####
#####
#####

#####
#...#
#...#
#...#
#####
```

`npm run export:puzzles` converts them to `src/puzzles/data/*.json`. The JSON keeps
`layers` verbatim, so the shapes port unchanged; clues are derived at load time.

The exporter also validates each puzzle and fails the run if one is broken: ragged
layers, unknown characters, an empty shape, a shape that fills the whole block, or
a cavity sealed off from the outside (which could never be carved).

`01`–`06` are copied from the LÖVE game. `07-cup` is new: a 5×5×5 sculpture whose
cavity is reachable from the top, so it can be carved from any angle above the
block.

Select a puzzle directly with `?p=07-cup` (by id) or `?i=3` (by position).

The game starts at No. 1, and that matters. A fresh block is solid, so its outer
faces all belong to the sculpture — chiselling the nearest corner is *always* a
mistake. The numbers are what tell you otherwise: read a face, and if its number
is smaller than the row behind it, part of that row has to go.

## Verifying

```bash
npm test          # headless rules tests (no browser)
npm run typecheck
npm run build     # static build in dist/
```

The browser checks drive the real UI:

```bash
npm run build
npm run preview &                 # serves dist/ on :4173
npm run smoke                     # 18 checks, screenshots in .smoke/
npm run shots                     # visual review, screenshots in .shots/
```

`smoke.mjs` proves, among other things, that clicking runs the tool, that dragging
orbits without marking, that a long press on touch brushes, that the whole
sculpture can be carved by clicking to reach the win state with no lives lost, and
that three rejected chisels end the run.

`window.__gridstone` is exposed as a smoke-test hook, in the spirit of the
original's `--smoke-carve` flag.

## Notes on the port

Kept from the original:

- The layer-block puzzle format and `name` header
- Clue definitions and the win condition (remaining cubes must equal the shape)
- Chisel/brush tool pair, secondary action on the other tool, `X` to swap
- Strict mode: a chisel that would hit the sculpture is refused and costs a life
- Brush notes are purely advisory — a painted cube still chisels normally
- Auto-paint: a break that satisfies a line marks every remaining cube in it
- Clue totals agree across axes (asserted in the tests for every puzzle)

Deliberately different, because the presentation is a rebuild rather than a
translation:

- **Real 3D instead of an isometric projection.** The original projected a fixed
  view and yawed in 90° steps; here the camera orbits freely, and the shadow and
  bevels do the depth work.
- **No layer slicing.** With a free orbit you can see into a cavity directly, so
  the Up/Down layer trick is not needed.
- **One life per rejected chisel** rather than one per drag stroke. Here a press is
  a single action, so the two are the same rule.
- **Not ported:** the hint/energy economy, progress persistence, the 2D game, the
  menu and title screens, procedural audio. The 2D half is out of scope for the
  3D port; the rest are candidates for later.

## Next steps

- Numbers printed on the block's faces, as the original did — **done**; see
  `src/logic/faces.ts` and `src/render/ClueNumbers.ts`
- Outline post-processing to highlight the target silhouette
- Camera tweens when switching puzzles, and a "continue" that remembers progress
- Difficulty curve, medals, and a gallery of 6×6×6+ sculptures
- Progress persistence (`localStorage`) and a puzzle picker

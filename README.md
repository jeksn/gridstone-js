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

- Instanced cube grid rendered with a single `InstancedMesh` — flat, untextured
  cubes so the numbers on them stay the loudest thing on screen
- Orbit camera: drag the block (or the background) to turn it, wheel/pinch to
  zoom; a press on a cube is a grab, never an accidental cut
- **Click or tap to carve; `Shift` + drag to sweep a whole row in one stroke**, as
  the stylus original does. The block stays grabbable, so turning it costs nothing
- Raycast picking against the live instance list
- Two tools — **chisel** (break) and **brush** (keep note) — with strict rules and
  three lives, shown as a two-button switch rather than one button that renames
  itself
- **Clue numbers printed on every exposed cube face**, as Picross 3D does — one
  instanced quad per number, drawn procedurally (no font or image files). A line
  carved down to its answer fades its numbers out
- **Two ways to read a face**: the line **total** (how many shape cubes are in the
  line) or the nonogram **runs** (`1 2 1`). The switch is in the HUD, or start in
  runs with `?clues=runs`
- A refused chisel flashes the offending cube red and says why in a notice; a
  refused sweep ends the stroke, so one mistake costs one life
- Win detection, auto-paint of satisfied lines, win/lose overlays
- **22 puzzles across four worlds** — workshop, café, forest and night — each
  world a scene, a light rig and a shelf of sculptures that grows in size
- **Slice grips on X, Y and Z** — drag a labeled grip on the block to hide layers
  and reach cubes inside; the cut face carries the full line clue, because the
  hidden cubes still count
- A **non-blocking win screen**: the finished sculpture turns gold, the live HUD
  steps aside, and the block can still be orbited and zoomed behind the result card
- A level-select screen with world tabs, per-world progress and a pixel glyph for
  every unsolved card; the rules live in their own modal, not on the title screen
- Pixel-art chrome: square corners, ink outlines, hard offset shadows, a scanline
  wash and CSS-drawn level glyphs
- Four hand-drawn SVG dioramas behind the block, one per world, with a matching
  3D light rig; picking a world tab previews it
- Desktop, touch and keyboard input, responsive layout

## Controls

| Input | Action |
| --- | --- |
| Drag (mouse or one finger) | Turn the block — start anywhere, including on a cube |
| Click / tap a cube | Use the current tool on that cube |
| `Shift` + drag on a cube | Sweep the current tool across every cube the drag crosses |
| Pen drag on a cube | Sweep (a stylus has no separate camera button) |
| Right drag | Turn the block |
| `Space` / `Alt` + drag | Turn the block (kept for old muscle memory) |
| Right click | Use the *other* tool |
| Long press (touch), release | Use the *other* tool |
| Long press (touch), drag | Sweep with the current tool |
| `1` / `2`, or the tool buttons | Pick chisel / brush |
| `X` | Swap chisel ↔ brush |
| Drag the `X` / `Y` / `Z` grip | Hide layers along that axis; drag back out to restore |
| Double-click / double-tap a grip | Restore that axis |
| `S` | Focus the next slice grip |
| Arrow keys on a focused grip | Hide / restore a layer (`Home` / `End` for the ends) |
| `0` | Show every layer again |
| `←` `→` `↑` `↓` | Turn the block (`Shift` for a fine step) |
| `F` | Recentre the view |
| `R` | Restart the puzzle |
| `H` | Open the rules card |
| `Esc` | Back to the level list |

Carving and the camera no longer compete for the press. A bare drag always turns
the block; a click acts on one cube; `Shift` (or a pen) claims the drag for a
sweep. On touch, a long press arms a sweep — release without moving uses the other
tool, drag sweeps with the current one. The block is the most natural handle, so
it stays grabbable, and it is impossible to lose a life just by turning the view.
A stroke is still one action per cube and one life at most: a sweep that hits the
sculpture stops there instead of draining the rest of the block.

## Architecture

The point of the port is a clean split between rules and presentation: the logic
layer is plain TypeScript with no three.js, DOM or browser dependency, so it is
unit tested headlessly and could be driven by a different renderer.

```
src/
  logic/            pure game rules — no rendering, no DOM
    types.ts        shared vocabulary (cells, axes, tools, status)
    worlds.ts       world ids, names and the order a player meets them
    puzzle.ts       CubePuzzle: shape, line totals and run patterns per axis
    board.ts        CubeBoard: marks, brush notes, line counts, win detection
    faces.ts        which cube faces are visible, and the clue each carries
    game.ts         CarveGame: tools, lives, strict-move rules, status
    progress.ts     localStorage solve history
  render/           three.js presentation
    Stage.ts        renderer, world light rigs, shadow catcher, orbit camera
    BlockView.ts    InstancedMesh block + hover frame + picking
    ClueNumbers.ts  clue labels on every exposed face, totals or runs
    layout.ts       shared block offset and cube size
    PointerInput.ts press / stroke / camera-gesture state machine
    SliceHandles.ts large labelled X/Y/Z grips projected onto the cut faces
  ui/
    Hud.ts          in-game DOM overlay and win/lose card
    Menu.ts         start screen: world tabs, level shelf, progress
    Help.ts         the rules modal
    Scene.ts        inline SVG pixel diorama per world
  puzzles/data/     generated puzzle JSON
  puzzles/index.ts  catalogue, sorted by world then position
  app.ts            wires logic + render + UI together
  main.ts           boot: ?p= / ?i= / ?world= / ?clues=
puzzles/txt/        puzzle sources, one directory per world
tools/
  export-puzzles.mjs  .txt -> JSON exporter with validation
  smoke.mjs           headless browser test of the real UI
  shots.mjs           visual review screenshots
tests/logic.test.ts   headless rules tests
docs/                 architecture, controls, puzzles/worlds, testing, roadmap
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
The exporter also adds `world` and `order` (the leading number of the filename),
which the catalogue uses to sort the journey.

Worlds are directories under `puzzles/txt/`: files sitting directly there are the
**workshop** (which keeps the original seven ids, and therefore old saved
progress), while `cafe/`, `forest/` and `night/` name the other worlds. A new world
is a directory plus an entry in `src/logic/worlds.ts`; the menus, accents and
scene hook follow from that.

The exporter validates each puzzle and fails the run if one is broken: ragged
layers, unknown characters, an empty shape, a shape that fills the whole block, a
cavity sealed off from the outside (which could never be carved), an unknown
world or a duplicate id.

`01`–`06` are copied from the LÖVE game. `07-cup` and the fifteen sculptures in
`cafe/`, `forest/` and `night/` are new. Sizes and difficulty rise across the
worlds: 3×3×3 teaching blocks in the workshop, 4×4×4 and 5×5×5 in the café and
forest, and the last night shifts with 5-deep shapes.

Select a puzzle directly with `?p=night-05-chest` (by id) or `?i=3` (by global
position). `?world=forest` starts at that world's first sculpture; `?room=night`
is kept as an alias for old links. `?clues=runs` starts with run patterns.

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
npm run smoke                     # browser checks, screenshots in .smoke/
npm run shots                     # visual review, screenshots in .shots/
```

`smoke.mjs` proves, among other things, that a press on a cube runs the tool
exactly once, that a drag from the background orbits without marking, that a drag
that starts on a cube also turns it without marking or costing a life, that
`Shift` + drag applies the tool to several cubes as one stroke, that a long press
on touch arms and then brushes on release, that dragging a slice grip hides a layer
and exposes an interior cube on the cut face, that the whole sculpture can be carved to the
win state with no lives lost, and that three rejected chisels end the run.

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
- **Layer slicing is back, and on all three axes.** The original's `Up`/`Down`
  only cut the top of the block. The free-orbit port keeps that height slice and
  adds X and Z, because the camera can look at any side. A slice is a **view
  filter**: hidden cubes still count in the clue, and the cut face shows the
  full line clue, so no rule changes when a layer is hidden.
- **One life per rejected stroke**, as the original charged. A sweep that meets
  the sculpture stops there: it costs one life, not one per cube it had left.
- **A bare drag turns the block, even on the cubes; `Shift` + drag sweeps.** The
  stylus original had no camera gesture to compete with the tool, so the port
  makes the block itself the grab handle and keeps the sweep one modifier away.
- **Not ported:** the hint/energy economy, the 2D game, procedural audio. The 2D
  half is out of scope for the 3D port; the rest are candidates for later.

## Look and feel

The block is three flat colours and a tiny bevel: unbroken cube, keep-note cube,
and the cube under the pointer. There is no texture anywhere, on purpose — the
clue numbers are small and there are dozens of them, so the surface they sit on
has to stay quiet. What sells the material is the lighting: a bright key from
above, a cool fill, a soft contact shadow on a table.

The chrome around it is deliberately not "web app". Corners are square, controls
are thick ink outlines with hard offset shadows, text is uppercase monospace, and
a faint scanline wash sits over the whole scene. Level cards get a deterministic
4×4 pixel glyph derived from the puzzle id, so an unsolved shelf still has a face
without revealing a silhouette. `ui/Help.ts` owns the rules card; neither the
title screen nor the in-game HUD carries a manual any more.

Each world is both a place and a palette. `ui/Scene.ts` draws a hand-built inline
SVG diorama — pegboards and a bench, a café window and pendant lamps, canopy and
mushrooms, a moon and pines — and `Stage.setWorld()` dresses the 3D light rig to
match. `[data-world=…]` supplies the UI accent, so switching a world tab previews
the room behind the menu and then walks into the sculpture. None of it is an
image file: the scenes are rectangles on a small grid, scaled with `crispEdges`,
and the UI is gradients, borders and shadows.

Adding a world means a directory of puzzles, an entry in `logic/worlds.ts`, one
SVG string in `Scene.ts` and one light palette in `Stage.ts`. If a world ever
wants real 3D set-dressing rather than a backdrop, that is instanced props added
to `Stage` — additive, and not required for the puzzle to read.

## Clue styles

A face can be labelled two ways, both derived from the same solution:

| Mode | Face reads | What it tells you |
| --- | --- | --- |
| `total` (default) | `3` | How many shape cubes are in the line. Enough to carve, not enough to place cubes. |
| `runs` | `1 1` | The nonogram run pattern: cubes in two groups, in that order from this face. Pins positions down. |

Runs are directional, so the two ends of one line carry the pattern reversed —
`1 2` at one end is `2 1` at the other, which `faces.ts` handles and the tests
assert. A line with no shape cubes prints `0` in both modes.

Totals stay the default because Picross 3D itself prints totals, and because a
total is what teaches the 3D rule ("the row behind this face"). Runs are there for
players who want the nonogram deduction to be exact.

## Roadmap and working docs

The backlog, acceptance criteria, known gaps and the architecture, control and
testing notes live in [`docs/`](docs/README.md). Start with
[`docs/roadmap.md`](docs/roadmap.md) for what is next, or
[`docs/architecture.md`](docs/architecture.md) before changing a layer.

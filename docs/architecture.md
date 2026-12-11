# Architecture

The port is a clean split between rules and presentation. The logic layer is
plain TypeScript with no three.js, no DOM and no browser dependency, so it can be
unit-tested headlessly and driven by a different renderer. Everything else is
disposable.

## Dependency direction

```
                 src/logic/  (no imports from anywhere else in src/)
                     ▲
          ┌──────────┴──────────┐
          │                     │
      src/render/            src/ui/         src/puzzles/
      (three.js)             (DOM)           (generated JSON + catalogue)
          │                     │                     │
          └──────────┬──────────┴─────────────────────┘
                     ▼
                 src/app.ts  (the only layer that knows all of them)
                     ▼
                 src/main.ts
```

`src/render/` imports `logic` **types** and `logic/worlds` (for the light-rig
palette). It never asks the rules a question. `src/ui/` imports logic types and
`WorldInfo`. Neither renderer nor UI imports the other's internals; `app.ts`
owns the instances.

## File map

### `src/logic/` — rules

| File | Responsibility |
| --- | --- |
| `types.ts` | Shared vocabulary: `CellPos`, `LineAxis`, `Tool`, `GameStatus`, `PuzzleJson`. |
| `puzzle.ts` | `CubePuzzle`: parses layers, derives line totals and nonogram runs, exposes `isSolid`, `inBounds`, `index`, counts. |
| `board.ts` | `CubeBoard`: which cubes stand, brush notes, line counts, auto-paint, win test. |
| `faces.ts` | Which cube faces are exposed and what clue each carries, including reversed run patterns and slice cut faces. |
| `game.ts` | `CarveGame`: selected tool, lives, strict chisel refusal, brush, status, moves. |
| `worlds.ts` | `WorldId`, `WORLD_ORDER`, per-world name/tagline/blurb, `worldRank`. |
| `progress.ts` | localStorage solve history (injectable storage, corruption-safe). |

### `src/render/` — three.js

| File | Responsibility |
| --- | --- |
| `Stage.ts` | Renderer, camera, `OrbitControls`, shadow catcher, per-world light rig, `fitBlock`, `orbitBy`. |
| `BlockView.ts` | One `InstancedMesh` for all visible standing cubes, per-instance colour, raycast picking, hover ring, refused-cube flash, finished-sculpture reveal colour. |
| `ClueNumbers.ts` | Procedurally drawn number quads on exposed (and slice-cut) faces; totals or runs. |
| `layout.ts` | Shared cube size and block offset. |
| `PointerInput.ts` | Gesture state machine: click, sweep, orbit, long press, modifiers. See [controls.md](controls.md). |
| `SliceHandles.ts` | Three large DOM grips projected onto the block's X/Y/Z cut faces; drag and keyboard slicing. |

### `src/ui/` — DOM

| File | Responsibility |
| --- | --- |
| `Hud.ts` | In-game status, tool switch, clue switch, readout, toast, win/lose card copy. |
| `Menu.ts` | Title screen, world tabs, level shelf, progress, per-level glyph. |
| `Help.ts` | Rules dialog, focus save/restore, backdrop close. |
| `Scene.ts` | Hand-built inline SVG pixel diorama per world (no image files). |

### `src/puzzles/` and `src/main.ts`

- `puzzles/index.ts` builds the sorted catalogue: world rank first, then the
  puzzle's `order`, then id.
- `main.ts` picks the start index from `?p=`, `?i=` or `?world=` (alias `?room=`),
  picks `?clues=runs`, boots `App`, and exposes `window.__gridstone` for the
  smoke suite.

## Boot and puzzle-load flow

```
main.boot()
  pickStartIndex(catalog)          ?p= / ?i= / ?world=
  new App(canvas, catalog, index, { clueMode })
    new Stage(canvas)              renderer, camera, lights, floor
    new Hud / Menu / Help / Scene / Progress
    new PointerInput(handlers)
    load(index)
      CubePuzzle.fromJson(json)
      new CarveGame(puzzle, { strict: true, maxLives: 3, tool })
      new BlockView(puzzle)        fresh InstancedMesh, revealed = false
      new ClueNumbers(puzzle)
      stage.fitBlock(w, h, d)
      block.sync(board)
      numbers.sync(board)
      hud.setPuzzle(...)           clears win/lose classes
      previewWorld(json.world)     Scene + Stage light rig + [data-world]
    openMenu()                     autoRotate on, HUD hidden
```

`load()` is the only place that rebuilds the block. `restart()` keeps the same
`BlockView` and calls `game.reset()`, `block.setRevealed(false)`, `sync`, then
re-shows the numbers.

## Move flow

Every accepted action goes through exactly one `CarveGame` method.

```
PointerInput
  click / timed stroke
    App.handleStroke(hit, first)       or App.handleOther(hit)
      game.chisel(...) / game.brush(...)
        ActionResult { ok, wrong, cell, autoPainted, lostLife, solved }
      refused chisel  -> pointer.endStroke(), block.flashCell(), toast
      accepted chisel -> block.sync(), numbers.sync(), progress, stats
      solved          -> numbers hidden, block.setRevealed(true),
                         hover cleared, progress.recordSolve(), win card
```

Important consequences:

- A **stroke** is one action per cube but **one life at most**: a wrong chisel
  ends the stroke (`refuseChisel` calls `pointer.endStroke()`), so the rest of a
  sweep is not charged.
- The brush's first cube decides the paint value for the whole sweep, so a drag
  cannot flip cubes back off as it crosses them.
- A `chisel` accepted on a cube that is not shape removes it and may auto-paint
  satisfied lines through it. `autoPaintLinesFor` only looks at lines through
  the broken cells, so trivially satisfied lines do not reveal the shape at the
  start.
- `CarveGame` increments `moves` for accepted chisels and brushes. Refused
  chisels cost a life but do not increment `moves`.

## Win flow

`Hud.showOverlay` receives `{ kind: 'won' }` and turns the overlay into a
non-modal bottom card:

- `#overlay.overlay--won` has `pointer-events: none`; only the card re-enables
  them. The canvas keeps orbit/zoom input.
- `#app.is-won` hides `.panel`, `.bar--bottom` and `.toast`; the top bar stays so
  Levels and Restart are still one click away.
- `BlockView.setRevealed(true)` recolours every standing cube the same gold and
  ignores hover; `ClueNumbers` is hidden.
- `overlayCard` gets `aria-modal="false"` for a win; a loss stays a modal with
  the backdrop.
- Opening the level list hides the card (`openMenu` calls `hud.hideOverlay`), but
  `closeMenu` calls `maybeShowOverlay()` when the run had already ended, so the
  result card returns instead of leaving a finished puzzle with no way forward.

## Slice flow

`App.slice` is `{ x, y, z }`, the number of visible layers from the negative
side of each axis. `App.isVisible` is passed to both view rebuilds:

```
slice grip drag / focused arrow key / reset / load / restart
  -> App.setSliceValue / resetSliceAxis / resetSlice
  -> BlockView.sync(board, isVisible)     instance list = visible cubes only
  -> ClueNumbers.sync(board, isVisible)   faces at cut boundaries get clues
  -> handles.setSlice(slice)
  -> pointer.resetHover()
```

`faces.exposedFaces(board, isVisible)` treats a hidden neighbour as absent but
keeps counting it in `remaining` and the clue. That is why a cut face can be
clicked and still reads the full line number. A win resets the slice to full
before `BlockView.setRevealed(true)`.

`SliceHandles` is deliberately DOM, not a `THREE.Mesh` overlay: the grips keep a
56 px (60 px touch) target, are focusable sliders, and their pointer handlers do
not touch the canvas camera. `App.start` calls `update()` after `Stage.render()`
so the DOM positions track orbit damping and resize.

## Coordinates and clue names

`x` runs `0..w-1`, `y` runs `0..h-1` with **0 at the bottom**, `z` runs
`0..d-1`. Flat arrays are indexed `(y, z, x)`, matching the original's
`solution[y][z][x]` nesting.

Clues are named for the axis that *varies*:

| Clue | Line varies | Address |
| --- | --- | --- |
| `clueV` | `y` | `(x, z)` |
| `clueX` | `x` | `(y, z)` |
| `clueZ` | `z` | `(x, y)` |

This naming is used consistently in `faces.ts`, `board.countLine` and
`autoPaintLinesFor`; changing it is a cross-layer change.

## State ownership

| State | Owner |
| --- | --- |
| Board marks, paint notes, lives, moves, status | `CarveGame` / `CubeBoard` |
| Current tool | `CarveGame` (survives restart and puzzle load) |
| Current puzzle index, hover, overlay-shown flag, stroke bookkeeping, slice state | `App` |
| Slice grip DOM, drag maths and focus | `SliceHandles` |
| Pointer gesture state | `PointerInput` |
| Camera, lights, floor, world palette | `Stage` |
| Solve history | `Progress` |
| DOM text and pressed states | `Hud` / `Menu` / `Help` |
| World selection preview | `Menu` → `App.previewWorld` → `Scene` + `Stage` |

`App` holds no rules. `Hud` holds no game state beyond the last rendered lives
count. `Stage` knows block dimensions but not puzzle contents.

## Rendering notes

- One `InstancedMesh` per block, one instance per standing cube. `BlockView.sync`
  rebuilds matrices and colours from `board.presentCells()`; `syncOne` updates a
  single brush note without rebuilding.
- `instanceIds: Map<"x,y,z", instanceId>` keeps hover O(1); the raycast itself
  returns `instanceId` straight into the live cell list.
- The cube geometry is a `RoundedBoxGeometry` with a 0.02 bevel. The bevel is
  deliberately tiny: a larger one swallows the small clue quads near the edges.
- Clue labels are generated on a canvas and instanced per digit string; there is
  no font file in the bundle.
- The floor is a `ShadowMaterial` circle, not a visible surface. The page
  background and the SVG world scene show through the transparent canvas.
- `Stage.fitBlock` frames the union sphere of the block, with a portrait reserve
  for the bottom HUD. `resize()` only pushes the camera back if needed, so the
  player's orbit angle survives a window resize.
- Vite splits `three` into its own chunk (`manualChunks`) and raises the warning
  limit to 700 kB; the app chunk stays around 64 kB.

## Presentation/UI invariants

- The block is the only 3D object the player interprets. World scenes are SVG
  behind the canvas, not geometry in the scene.
- A reachable face must always show a readable clue; `faces.ts` is the authority
  on which faces are exposed. A slice hides cubes from the positive side and
  makes the neighbour's face a cut surface, but the clue remains the full line
  clue because the hidden cubes still exist.
- `BlockView.sync(board, isVisible)` and `ClueNumbers.sync(board, isVisible)` must
  receive the same predicate; otherwise the visible cubes and their numbers
  disagree. The slice is a view filter, never a board mutation.
- On win, slice is reset to full before the reveal; the finished sculpture is not
  shown cut open.
- On win, no number quads remain visible and every standing cube uses the reveal
  colour. On loss, the numbers remain so the player can see what went wrong.
- The level-select never reveals an unsolved shape name; it shows a deterministic
  glyph derived from the id instead.
- The live HUD and the result card never both claim the bottom of a won screen.

## Extension points

- **New rule** → `src/logic/`, tested in `tests/logic.test.ts`; then call it from
  `App` and render the result.
- **New input gesture** → `PointerInput` state machine plus `App` handlers; see
  [controls.md](controls.md).
- **New world** → [puzzles-and-worlds.md](puzzles-and-worlds.md).
- **New UI panel** → `src/ui/`, wired from `App`; keep copy out of the game loop
  where possible (`overlayFor` is the model).

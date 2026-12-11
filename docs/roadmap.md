# Roadmap

This is the working backlog. `README.md` keeps the player-facing summary; this
file is the source of truth for what is done, what is missing and what "done"
means for the next piece.

## Status

| Area | State | Notes |
| --- | --- | --- |
| Core carve rules | Done | Strict chisel, brush notes, lives, auto-paint, win/lose. |
| Puzzle catalogue | Done | 22 puzzles, four worlds, exported and validated. |
| Level select | Done | World tabs, per-world progress, hidden names, glyphs. |
| Pixel UI | Done | Title screen, HUD, help modal, result card, responsive layout. |
| World presentation | Done | Four SVG dioramas + matching 3D light rigs. |
| Input | Done (v2) | Bare drag turns; click acts; `Shift`/pen sweeps; touch long-press arms. |
| Post-win inspection | Done | Non-modal result card; finished sculpture can be orbited/zoomed. |
| Slice view | Done | Drag grips on all three axes; cut faces carry the full line clue; original Y-only. |
| Progress | Partial | Solve history + best moves; no in-progress resume or reset UI. |
| Accessibility | Partial | Keyboard orbit and focus save/restore; no keyboard cursor/focus trap. |
| Audio | Not started | Original had procedural audio. |
| Puzzle generation | Not started | Shapes are hand-authored. |
| Hint economy | Not started | Not ported; currently no hints. |
| 2D mode | Out of scope | This project is the 3D port. |

## What is missing from the previous work

The old README had a short "Next steps" list; it is now this file. The concrete
gaps are:

1. **No resume.** `Progress` stores solves only. A refresh or a new boot starts
   at puzzle 1 (unless a URL parameter says otherwise), and "Continue" means
   "the puzzle currently loaded", not "the last puzzle played".
2. **No progress reset UI.** `Progress.clear()` exists but nothing calls it.
3. **No puzzle generator.** Growing the catalogue means drawing layers by hand.
4. **Run-settling is coarse.** Auto-paint fires when a line's standing count
   equals its total. In runs mode the exact standing pattern is known, so the
   deduction could be tighter and paint more often.
5. **No keyboard cursor.** Arrows orbit, but there is no way to select a cube
   and apply a tool without a pointer.
6. **No audio, medals, camera tweens, outline pass, real 3D props or hint
   economy.** These are presentation/content additions, not correctness gaps.
7. **No automated visual regression.** Layout is verified with DOM geometry;
   screenshots are for humans.
8. **No unit tests for `PointerInput`.** The smoke suite covers gestures.

## Backlog

### P1 — make the game comfortable to live in

#### 1. Resume the last puzzle

Persist the last played puzzle id (and optionally the current board) and use it
for the menu's Continue button and a fresh boot.

Acceptance criteria:

- `Progress` stores `lastPlayed: { id, at }` in the existing key or a sibling key.
- Opening the menu after a reload shows Continue on the last puzzle, even if it
  was not solved.
- A solved puzzle still shows the correct revealed name and best moves.
- Storage unavailable/corrupt falls back to puzzle 1 without throwing.
- Unit tests cover the fallback and the "solved but not last" cases.
- A "Reset progress" action (with confirmation) clears solves and last played.

#### 2. Exact run-based auto-paint

When a line's standing cubes match the nonogram run pattern, every standing cube
is provably shape. Use that to paint keeps instead of waiting for `standing ===
total`.

Acceptance criteria:

- `CubeBoard` compares the standing pattern against `CubePuzzle`'s run data for
  the line, including reversed direction from the opposite face.
- Totals mode still displays totals; the deduction is an internal truth, not a
  UI mode.
- Existing auto-paint tests pass; new tests cover a gapped line that totals alone
  cannot settle.
- No line is painted at the start unless it is trivially satisfied through a
  broken cube (same trigger set as today).

#### 3. Keyboard cursor

Make the whole game playable without a pointer.

Acceptance criteria:

- Arrow keys move a highlight across visible faces in screen-space steps;
  `Shift`+arrows keep the fine camera turn, or move the cursor by one cube.
- `Enter`/`Space` applies the current tool; `X` swaps; `Esc` levels; `R` restart.
- The hover readout follows the cursor.
- A puzzle can be solved with the keyboard alone in a smoke check.
- The help card documents it.

### P2 — presentation and content

#### 4. Seeded puzzle generator

`tools/generate-puzzles.mjs` picks a size/world, grows a connected shape, and
writes `.txt` sources.

Acceptance criteria:

- Deterministic with `--seed`; no unseeded runs in CI.
- Rejects shapes that fill the block, have a sealed cavity, or are a single flat
  slab (unless intentionally allowed).
- Emits names and leading file numbers without collisions.
- The existing exporter validates every generated file.
- A small generated set is added to at least one later world, with the catalogue
  count and smoke expectations updated.

#### 5. Camera and reveal motion

- Tween the camera between puzzle loads and on recentre.
- A short reveal beat on win: the gold colour settles, the camera holds, then the
  result card rises.
- Respect `prefers-reduced-motion`.

#### 6. Medals and difficulty curve

- Per-puzzle medal thresholds based on moves/lives.
- A visible difficulty indicator derived from size and shape, not hand labels.
- Menu cards show earned medals.

#### 7. Audio

- Procedural chisel/brush/refuse/win/lose cues, with a mute toggle persisted in
  storage. The original's audio was procedural; no asset pipeline is required.

#### 8. Set dressing and outline

- Optional instanced props with parallax for a world that wants them.
- An outline pass that highlights the target silhouette without obscuring clue
  numbers.

#### 9. Hint economy

Port the original's hint/energy idea only if it can be done without turning the
game into a shop. Acceptance: hints are earned, limited, and never required.

### P3 — nice to have

- Slice from either side of an axis (near/far cut planes) instead of only the
  positive side.
- Shareable seed / daily puzzle.
- PWA/offline install.
- Localisation.
- Reduced shadow-map size and DPR cap on low-power mobile devices.
- Visual regression snapshots (layout geometry first, images second).
- Extracting `PointerInput`'s decision table into a pure, unit-tested function.

## Known issues / sharp edges

- **Slow clicks are ignored.** A primary press held longer than `CLICK_MAX_MS`
  (900 ms) without moving is not a click on release. This prevents "held drag"
  from acting late, but a very slow click does nothing.
- **Pen default is carve.** A pen drag on a cube sweeps; to orbit with a pen, use
  `Space`/`Alt` or right-drag. This is intentional (stylus-native) but surprising
  for pen tablets.
- **Long-press semantics are two-stage.** Release without moving uses the other
  tool; moving after the arm sweeps with the current tool. Help explains it, but
  it is the least discoverable gesture.
- **The win card is a bottom strip.** On a very short screen it can overlap the
  lower part of a large sculpture; the landscape media query moves it to the
  top-right, and the block centre remains grabbable.
- **The smoke suite is one Chromium run.** Safari/Firefox and real touch hardware
  need manual checks.
- **Slice hides only the positive side.** Hide the side you are looking through
  and orbit to the cut face; a cut from the opposite direction needs a direction
  flag.
- **Slice grips are DOM-projected, not depth-tested.** They stay above the block
  by design so they are easy to grab; on extreme angles a grip can sit over a
  cube it is not attached to. The axis label and value disambiguate it.
- **The grips follow the camera every frame.** Any new HUD element that overlaps
  the block must stay below `.slice-handles` (z-index 4) or hide on menu/win like
  the grips do.
- **World additions touch several files.** The checklist in
  [puzzles-and-worlds.md](puzzles-and-worlds.md) exists because the exporter's
  `KNOWN_WORLDS`, `worlds.ts`, `Scene.ts`, `Stage.ts` and the CSS accents must
  agree.

## How to update this roadmap

- When a backlog item ships, move its row to **Status** and delete the detailed
  item (or leave a one-line "done" note if the acceptance criteria are useful
  history).
- Add new items with acceptance criteria, not just a title.
- Keep the **What is missing** list in sync; it is the first thing an agent
  should read after [README.md](README.md) and [architecture.md](architecture.md).
- If a decision is made *not* to do something (for example the 2D mode), say so
  explicitly so it is not re-litigated.

# Testing and verification

Two layers, deliberately different:

1. **Headless rules tests** (`tests/logic.test.ts`, Vitest) prove the puzzle
   logic without a browser.
2. **Smoke suite** (`tools/smoke.mjs`, Playwright) drives the built game and
   proves the DOM, three.js scene and pointer gestures work together.

A third script, `tools/shots.mjs`, writes review screenshots. It is not a test;
it is for humans.

## Commands

```bash
npm run typecheck
npm test
npm run build
npm run preview &        # serves dist/ on http://localhost:4173
npm run smoke
npm run shots
```

`smoke` and `shots` require the preview server. They use Chromium from
Playwright; no extra browser install is needed after `npm install`.

## What the unit tests cover

- Puzzle parsing, bounds, shape counts.
- Clue totals on every axis, and that totals agree across axes for every puzzle.
- Nonogram run patterns, including reversal at opposite faces and zero lines.
- Exposed faces, including slice cut faces: a hidden neighbour is a cut surface
  and its clue still counts the whole line.
- Board chisel/brush semantics, line counts, auto-paint and win detection.
- Strict-mode lives, refused chisels, move counts, status transitions.
- Catalogue worlds: every world present, unique order values, stable sorting.
- Progress record-keeping with injected storage.

If a change is a **rule**, it should get a unit test here first. The logic layer
has no DOM/three.js, so tests are fast and deterministic.

## What the smoke suite covers

`tools/smoke.mjs` launches the real page and asserts, among other things:

- Boot, WebGL context, puzzle 1, HUD/board agreement.
- Menu: world tabs, shelf counts, hidden names, help modal, world scene preview.
- Clicking a cube runs the tool once; clue numbers follow a carve; totals ↔ runs.
- A refused chisel costs a life, flashes red and explains itself.
- **Background drag** orbits without marking.
- **Drag starting on a sculpture cube** orbits without marking or costing a life
  (the regression test for the old "turning the block can chisel it" bug).
- **`Shift` + drag** sweeps the tool across neighbouring cubes as one stroke.
- Right-click uses the other tool.
- Touch: **one-finger drag orbits**, long press arms and then uses the other tool
  on release, long-press + drag sweeps, tap uses the current tool.
- Carving a whole puzzle reveals the win state, the result card is non-modal,
  the finished sculpture can still be turned, and the card returns after a trip
  to the level list.
- Slice grips hide layers, rebuild the visible block, expose an interior cube on
  the cut face, and `0` / double-click restore the layers.
- Losing all lives shows the loss modal.
- Level selection returns, reveals the solved name, and loads the next puzzle
  with a fresh board.
- No console errors or page errors.

The exact number of checks changes as the suite grows; the final line
`All checks passed` and the exit code are the signal, not a hard-coded count.

## The browser hook

`src/main.ts` exposes `window.__gridstone` (an `App`) after boot. The smoke
scripts use it to reason about the real state instead of pixels:

```js
window.__gridstone.game.status
window.__gridstone.game.board.remaining
window.__gridstone.stage.camera.position
window.__gridstone.pointer.cellAtClientPoint(x, y)
window.__gridstone.block.worldPosition(x, y, z)
```

Useful helpers in `tools/smoke.mjs`:

| Helper | Purpose |
| --- | --- |
| `readState(page)` | Snapshot puzzle, dims, lives, moves, remaining, painted, camera, HUD text. |
| `settle(page)` | Wait until OrbitControls damping stops moving the camera. |
| `findVisibleTarget(page)` | Screen point of a visible cube that is safe to chisel. |
| `findVisibleSolid(page)` | Screen point of a visible sculpture cube. |
| `backgroundPoint(page)` | Screen point not over any cube. |
| `findStrokePair(page)` | Two screen points on neighbouring cubes, for sweep tests. |
| `centreOf(page)` | Canvas centre. |
| `checkTouch(page)` | The touch/pen gesture block. |

## Adding a check

1. Prefer state over pixels. Read `game`, `board`, camera position, DOM text or
   computed style.
2. For camera gestures, start the drag **on a sculpture cube** and assert that
   `lives`, `moves` and `remaining` did not change. This is the class of bug the
   input suite exists to prevent.
3. For layout, measure `getBoundingClientRect()`, `elementFromPoint()` and
   `getComputedStyle(...).display/pointerEvents`. These survive font and platform
   differences better than screenshots.
4. Call `settle(page)` after orbit drags before comparing camera positions.
5. If a gesture involves a timer (long press), poll for the observable state
   (`pointer.armed`, `game.moves`) with a real timeout instead of assuming
   wall-clock timing.
6. Touch gestures use CDP:
   ```js
   const cdp = await page.context().newCDPSession(page);
   await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
   await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...] });
   // touchMove..., touchEnd...
   ```
7. Close every check with a diagnostic string: expected vs actual values. When
   it fails in CI, the message should be enough to diagnose without a screenshot.

## Manual QA checklist

Desktop (1280×800):

- [ ] Drag the block: it turns; lives and cube count do not change.
- [ ] Click a safe cube: it disappears; numbers update.
- [ ] `Shift` + drag across cubes: one stroke, one action per cube.
- [ ] Right-click a cube: the other tool fires once.
- [ ] `Space`/`Alt` + drag over the block: turns only.
- [ ] `1`/`2`/`X`: tool switch stays in sync with the HUD.
- [ ] Slice: drag each of the X/Y/Z grips inward and outward; the value and block
      update without changing the cube count or clues.
- [ ] Double-click a grip restores that axis; `0` restores all axes.
- [ ] Slice a layer, click a cut-face cube, then reset and confirm all cubes return.
- [ ] Tab to a grip and use arrow keys; focus ring is visible and arrows do not
      orbit the block.
- [ ] Carve a puzzle to the win: card is at the bottom, HUD is gone, drag/zoom
      still work, Next/Levels work.
- [ ] Lose three lives: modal, Try again and Levels work.
- [ ] Open the level list and come back to a won puzzle: result card returns.

Phone (390×844 and 320×568):

- [ ] One-finger drag on a cube turns the block without carving.
- [ ] Tap carves; long press then release uses the other tool.
- [ ] Long press then drag sweeps.
- [ ] Pinch zooms; two fingers can turn.
- [ ] HUD, result card, help and menu fit without horizontal scrolling.
- [ ] Toast sits above the status panel, not on it.
- [ ] The three slice grips stay large, on-screen and reachable on a phone; they
      do not sit under the panel or top bar.

Landscape phone (640×360):

- [ ] The win card docks top-right and does not cover the block centre.
- [ ] The top bar title and buttons do not overlap.

## Known gaps and flakiness

- **No unit tests for `PointerInput`.** It is a DOM class with timers; the smoke
  suite is the current safety net. A future refactor could extract the gesture
  decision table into a pure function.
- **Orbit damping needs `settle`.** A camera comparison taken immediately after
  `pointerup` sees a still-moving camera; always settle first.
- **Timers and background tabs.** Chromium throttles timers in background tabs;
  `checkTouch` calls `bringToFront()` before arming a long press. Poll for
  `pointer.armed` rather than sleeping a fixed 420 ms.
- **The smoke suite is a single Chromium run.** It does not test Safari/Firefox
  or real touch hardware. Keep gestures within Pointer Events semantics.
- **Screenshots are not an oracle.** They are useful for human review, but agent
  verification should use measured state and geometry. Large images also bloat
  model context; don't attach them to a task unless a human asks.
- **Build before smoke.** `npm run preview` serves `dist/`, so run `npm run
  build` after changing `src/`; otherwise the suite exercises the previous
  bundle.

## Definition of done for a change

- [ ] `npm run typecheck` clean.
- [ ] `npm test` passes, with a new unit test for a new rule.
- [ ] `npm run build` succeeds.
- [ ] `npm run smoke` passes with a new check for a new interaction.
- [ ] `README.md` and the relevant `docs/` file describe the new behaviour.
- [ ] No new console errors in the smoke run.

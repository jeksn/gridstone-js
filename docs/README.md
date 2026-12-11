# Gridstone Carve — working docs

Notes for anyone changing this game, human or agent. The README explains what
the game *is*; these files explain how it is put together, how to verify a
change, and what is still missing.

## Read the one that matches the task

| If the task is… | Read |
| --- | --- |
| "How does the code fit together?" / where does a rule live? | [architecture.md](architecture.md) |
| Input, dragging, orbiting, touch, pen, keyboard | [controls.md](controls.md) |
| Add or edit a puzzle, add a world, change the exporter | [puzzles-and-worlds.md](puzzles-and-worlds.md) |
| Run tests, add a browser check, avoid flaky results | [testing.md](testing.md) |
| "What's next?" / what is unfinished? | [roadmap.md](roadmap.md) |

## Current state in one screen

- 22 puzzles, four worlds (workshop, café, forest, night), all in
  `puzzles/txt/`, exported to `src/puzzles/data/`.
- Pure TypeScript rules in `src/logic/`; three.js presentation in `src/render/`;
  DOM chrome in `src/ui/`; `src/app.ts` is the only wiring layer.
- 50 headless rule tests, plus a Playwright smoke suite against the built game.
- Slice view on all three axes: hide layers from one side to reach the inside;
  hidden cubes still count in the clues. The original LÖVE game sliced Y only.
- A finished puzzle is a **non-blocking reveal**: the result card docks at the
  bottom, the live-run HUD hides, and the sculpture can still be orbited and
  zoomed.
- `README.md` has the player-facing controls and the port notes. Do not duplicate
  those here; link to them instead.

## Ground rules for changes

1. **Rules do not move into the renderer or the DOM.** `src/logic/` is plain
   TypeScript with no three.js, no DOM and no browser globals. If a change needs
   a rule decision, put it there and unit-test it.
2. **`src/app.ts` wires, it does not decide.** It translates a gesture into a
   `CarveGame` call and reflects the result. If you find a rule in `app.ts`, it
   probably belongs in `logic/`.
3. **Every change gets verified, not just eyeballed.** See
   [testing.md](testing.md). Browser layout is checked with bounding boxes and
   hit testing; screenshots are written to `.shots/` and `.smoke/` for humans,
   not used as the pass/fail oracle.
4. **Progress and puzzle ids are compatibility surface.** Root-level puzzle ids
   keep old saves working. Renaming an id resets that puzzle's progress; renaming
   a world does not.
5. **Presentation stays quiet around the block.** The clue numbers are small and
   numerous. New decoration, colour or post-processing must not compete with
   them; the world scene lives *behind* the canvas for that reason.

## Commands

```bash
npm install
npm run dev              # Vite dev server
npm run typecheck
npm test                 # headless rules tests
npm run build            # typecheck + static build in dist/
npm run export:puzzles   # puzzles/txt/*.txt -> src/puzzles/data/*.json
npm run preview          # serve dist/ on :4173 for the browser suites
npm run smoke            # Playwright checks; writes .smoke/
npm run shots            # visual review; writes .shots/
```

`smoke` and `shots` expect `npm run preview` to be running on
`http://localhost:4173` (the scripts fail fast otherwise).

## Repository map

```
puzzles/txt/            puzzle sources, one directory per world
src/logic/              pure rules: puzzle, board, faces, game, worlds, progress
src/render/             three.js: Stage, BlockView, ClueNumbers, PointerInput
src/ui/                 DOM: Hud, Menu, Help, Scene
src/puzzles/            exporter output + sorted catalogue
src/app.ts              glue: input -> game -> view -> HUD
tests/                  Vitest rule tests
tools/                  exporter, smoke suite, screenshot script
docs/                   these notes
```

## Keeping these docs honest

If a change makes a statement here false, update the statement in the same
change. The roadmap especially should be edited when something is completed,
not left as a wish list that no longer matches the code.

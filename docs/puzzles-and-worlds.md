# Puzzles and worlds

Every level is a solid block with a sculpture hidden inside. The source format is
the original Gridstone text format; the exporter validates it and writes the JSON
the app imports.

## Text format

`puzzles/txt/.../01-cross.txt`:

```
name Cross

.#.
###
.#.

.#.
###
.#.

.#.
###
.#.
```

- The first non-empty line is `name <title>` (or `name: <title>`).
- Blank lines separate **layers**, listed **bottom to top** (`y = 0` first).
- Inside a layer, one line per **depth row** (`z`), one character per **x**.
- `#` is a cube; `.` (or any other character) is empty.
- All layers must be the same `d × w`; all rows in a layer must be the same
  width. The exporter rejects ragged input.

The parser trims each line, so indentation is harmless, but keep the grid
aligned for humans.

## JSON output

`npm run export:puzzles` writes one file per puzzle to `src/puzzles/data/`:

```json
{
  "id": "cafe-01-mug",
  "name": "Mug",
  "world": "cafe",
  "order": 1,
  "size": { "w": 4, "h": 3, "d": 3 },
  "layers": [["###.", "###.", "###."], ...]
}
```

- `layers` is kept verbatim; clues are derived at load time by `CubePuzzle`.
- `id` is the filename without `.txt` for workshop puzzles, or
  `<world>-<filename>` for puzzles in a world directory.
- `order` is the leading number of the filename (`01` → 1); the fallback is 999.
- `size` is derived from the parsed layers.

Do **not** hand-edit `src/puzzles/data/`: the exporter deletes and rebuilds the
directory on every run.

## Worlds and directories

```
puzzles/txt/
  01-cross.txt            <- workshop
  02-chair.txt
  cafe/
    01-mug.txt            <- id cafe-01-mug
  forest/
    01-acorn.txt
  night/
    01-candle.txt
```

- Files directly in `puzzles/txt/` are the **workshop**. Their ids are unchanged
  from the original seven, so old `localStorage` progress keeps working.
- A top-level subdirectory names a world. Deeper nesting is allowed; the id
  becomes `outer-inner-filename`.
- Unknown world directories are a hard export error. The list lives in
  `tools/export-puzzles.mjs` and must match `WORLD_ORDER` in
  `src/logic/worlds.ts`.
- The catalogue (`src/puzzles/index.ts`) sorts by `worldRank(world)`, then
  `order`, then id. The menu groups the result into world tabs.

## Validation rules

The exporter fails the whole run (exit 1) and lists every problem if:

- a file has no layers;
- the first layer is empty;
- a layer has a different row count, or a row a different width;
- a row contains a character other than `#` or `.`;
- the shape is empty (no cubes);
- the shape fills the whole block (nothing to carve);
- any empty cell is sealed off from the outside by cubes (it could never be
  carved from any angle);
- the world directory is unknown;
- two files produce the same id.

The sealed-cavity check flood-fills the outside air in 3D; an empty pocket
surrounded by cubes is rejected. If you intentionally want a hollow sculpture,
leave a carve path from the surface.

## Adding a puzzle

1. Pick the world and the next leading number. The filename controls both the id
   and the shelf order: `puzzles/txt/forest/06-fern.txt` → `forest-06-fern`,
   order 6.
2. Draw the layers bottom-to-top. Keep the block at most 5×5×5; larger blocks
   still work but are hard to read on a phone and slow the clue pass.
3. Run:
   ```bash
   npm run export:puzzles
   npm test
   npm run build
   ```
4. If the new puzzle changes the workshop shelf count, update the smoke
   expectation in `tools/smoke.mjs` (`start screen lists the first world's
   puzzles` expects 7) and the puzzle count in `README.md`.
5. Check it in the browser. A new puzzle is unsolved by default, so its name
   stays `???` until it is cleared.

Since ids are the progress key, **never rename an existing puzzle** unless you
intend to wipe its solve record.

## Adding a world

A world is presentation plus a slice of the catalogue. Checklist:

1. **Puzzles**: create `puzzles/txt/<world>/` with at least one `.txt`.
2. **World data**: add the id to `WORLD_ORDER` and a `WORLDS` entry (name,
   tagline, blurb) in `src/logic/worlds.ts`. Keep `WORLD_ORDER` in journey order.
3. **Exporter**: add the id to `KNOWN_WORLDS` in `tools/export-puzzles.mjs`.
4. **Backdrop**: add one inline SVG string to `src/ui/Scene.ts`, keyed by the
   world id. It must be a self-contained SVG; there are no image files.
5. **Light rig**: add the palette to `LIGHTING` in `src/render/Stage.ts` (sky,
   ground, hemisphere, key, fill, shadow, exposure). The cube colours must stay
   readable; don't push exposure or shadow opacity so far that the clue numbers
   lose contrast.
6. **UI accent**: add a `[data-world='<world>']` block in `src/style.css` with
   `--world-accent`, `--world-accent-2` and `--world-deep`.
7. **World tests**: `tests/logic.test.ts` asserts that every world is present and
   that orders are unique; adding the entry is enough, but run it.
8. **Screenshots**: add the world to the loop in `tools/shots.mjs` if you want
   the visual review set to cover it.
9. **Copy**: update the world count/tables in `README.md` and this doc if the
   journey changes.

The menu, tabs, `?world=` boot parameter, scene preview and light switching all
follow from those records; there is no per-world switch statement elsewhere.

## URL parameters

| Parameter | Effect |
| --- | --- |
| `?p=night-05-chest` | Start at the puzzle with that id, if found. |
| `?i=3` | Start at global position 3 (1-based). |
| `?world=forest` | Start at that world's first puzzle. |
| `?room=forest` | Old alias for `?world=`. |
| `?clues=runs` | Start with nonogram run patterns instead of totals. |

Invalid values fall back to puzzle 1. Starting at puzzle 1 is deliberate: a solid
block's outer faces are all sculpture, so chiselling the nearest corner is always
wrong; the early numbered puzzles teach the rule first.

## Progress

- Key: `gridstone-carve.progress` (`PROGRESS_KEY` in `src/logic/progress.ts`).
- Shape: `{ solved: { [puzzleId]: { moves, at } } }`. `recordSolve` keeps the
  fewest moves.
- The menu reveals a solved puzzle's name and best move count; unsolved cards
  show a deterministic glyph and `???`.
- Storage is probed on construction; private browsing or a full quota degrades to
  in-memory progress, never a crash.
- Only solves are stored. There is **no in-progress board save**; refreshing
  restarts the current puzzle, and a fresh boot starts at puzzle 1 unless a URL
  parameter says otherwise. See [roadmap.md](roadmap.md).

## Difficulty curve today

| World | Sizes | Role |
| --- | --- | --- |
| Workshop | 3×3×3 | Teach numbers, lines and the strict life rule. |
| Café | 4×4×4 | More lines, small cavities, first 5-cube shapes. |
| Forest | 5×5×5 | Tall shapes; vertical clues matter. |
| Night | 5×5×5, deeper | Largest silhouettes; few free deductions. |

Sizes are a guideline, not enforced. The shape and the number pattern decide the
difficulty more than the bounding box.

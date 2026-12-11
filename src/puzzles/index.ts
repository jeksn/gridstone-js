import type { PuzzleJson } from '../logic/types';
import { WORLDS, worldRank, type WorldId, type WorldInfo } from '../logic/worlds';

/**
 * Puzzle catalogue, ordered for play.
 *
 * The JSON files are generated from `puzzles/txt/**` by
 * `tools/export-puzzles.mjs`, which reads the same text format the LÖVE
 * original used, so the shapes port unchanged. Each file carries its `world` and
 * its position in that world; the catalogue sorts by world order first, so the
 * flat index the app uses is also the journey a player takes.
 */
const modules = import.meta.glob<PuzzleJson>('./data/*.json', {
  eager: true,
  import: 'default',
});

const loaded = Object.keys(modules)
  .sort()
  .map((path) => {
    const json = modules[path];
    // Defensive defaults keep an old export (from before worlds) playable.
    return {
      ...json,
      world: json.world ?? ('workshop' as WorldId),
      order: json.order ?? 999,
    };
  });

export const puzzleCatalog: PuzzleJson[] = loaded.sort(
  (a, b) => worldRank(a.world) - worldRank(b.world) || a.order - b.order || a.id.localeCompare(b.id),
);

/** One puzzle plus its flat index, so a caller never has to search for it. */
export interface CatalogEntry {
  json: PuzzleJson;
  index: number;
}

/** One world and the puzzles inside it, in play order. */
export interface WorldGroup {
  world: WorldInfo;
  entries: CatalogEntry[];
}

/** Group a catalogue by world, skipping worlds that have no puzzles. */
export function groupCatalog(catalog: readonly PuzzleJson[] = puzzleCatalog): WorldGroup[] {
  const byWorld = new Map<WorldId, CatalogEntry[]>();
  catalog.forEach((json, index) => {
    const list = byWorld.get(json.world);
    if (list) list.push({ json, index });
    else byWorld.set(json.world, [{ json, index }]);
  });

  return [...byWorld.entries()]
    .sort(([a], [b]) => worldRank(a) - worldRank(b))
    .map(([id, entries]) => ({ world: WORLDS[id], entries }));
}

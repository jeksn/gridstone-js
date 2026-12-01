import type { PuzzleJson } from '../logic/types';

/**
 * Puzzle catalogue.
 *
 * The JSON files are generated from `puzzles/txt/*.txt` by
 * `tools/export-puzzles.mjs`, which reads the same text format the LÖVE
 * original used, so the shapes port unchanged. Files load in filename order,
 * matching the original's alphabetical ordering rule.
 */
const modules = import.meta.glob<PuzzleJson>('./data/*.json', {
  eager: true,
  import: 'default',
});

export const puzzleCatalog: PuzzleJson[] = Object.keys(modules)
  .sort()
  .map((path) => modules[path]);

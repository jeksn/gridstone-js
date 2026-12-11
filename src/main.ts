import './style.css';
import { App } from './app';
import { puzzleCatalog } from './puzzles';
import type { PuzzleJson } from './logic/types';
import { isWorldId, type WorldId } from './logic/worlds';

/** Puzzle chosen on load: `?p=cafe-01-mug` picks by id, `?i=3` by position. */
function pickStartIndex(catalog: PuzzleJson[]): number {
  const params = new URLSearchParams(window.location.search);

  const byId = params.get('p');
  if (byId) {
    const found = catalog.findIndex((p) => p.id === byId);
    if (found >= 0) return found;
  }

  const byIndex = Number(params.get('i'));
  if (Number.isInteger(byIndex) && byIndex >= 1 && byIndex <= catalog.length) {
    return byIndex - 1;
  }

  // `?world=cafe` starts at that world's first sculpture.
  const world = params.get('world') ?? params.get('room');
  if (isWorldId(world)) {
    const found = catalog.findIndex((p) => p.world === world);
    if (found >= 0) return found;
  }

  // Start at puzzle 1. A solid block's outer faces are all part of the
  // sculpture, so the familiar first idea — "chisel the visible corner" — is
  // always a mistake; the numbered puzzles in order are what teach the rule.
  return 0;
}

function startWorld(catalog: PuzzleJson[], index: number): WorldId {
  return catalog[index]?.world ?? 'workshop';
}

/**
 * Which clue the faces print: the line total, or the nonogram run pattern
 * (`1 2 1`). Both are derived from the same solution, so this is a lens on the
 * puzzle, not a different puzzle.
 */
function pickClueMode(): 'total' | 'runs' {
  return new URLSearchParams(window.location.search).get('clues') === 'runs'
    ? 'runs'
    : 'total';
}

function showFallback(): void {
  const fallback = document.getElementById('fallback');
  if (fallback) fallback.hidden = false;
  for (const id of ['stage', 'puzzle-name', 'puzzle-meta']) {
    document.getElementById(id)?.setAttribute('hidden', '');
  }
}

function boot(): void {
  const canvas = document.getElementById('stage');
  if (!(canvas instanceof HTMLCanvasElement)) {
    showFallback();
    return;
  }

  try {
    const root = canvas.parentElement;
    const startIndex = pickStartIndex(puzzleCatalog);
    if (root) root.dataset.world = startWorld(puzzleCatalog, startIndex);

    const app = new App(canvas, puzzleCatalog, startIndex, {
      clueMode: pickClueMode(),
    });
    app.start();
    // Smoke-test hook, in the spirit of the original's `--smoke-carve` flag:
    // lets a headless browser drive the real UI instead of guessing pixels.
    (window as unknown as { __gridstone?: App }).__gridstone = app;
  } catch (error) {
    // Most often a missing WebGL context; say so instead of showing a blank page.
    console.error('Could not start Gridstone Carve:', error);
    showFallback();
  }
}

boot();

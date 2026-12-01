import './style.css';
import { App } from './app';
import { puzzleCatalog } from './puzzles';
import type { PuzzleJson } from './logic/types';

/** Puzzle chosen on load: `?p=07-bowl` picks by id, `?i=3` by position. */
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

  // Default to the largest block, which is the most interesting first view.
  let best = 0;
  let bestCells = 0;
  catalog.forEach((p, i) => {
    const cells = p.size.w * p.size.h * p.size.d;
    if (cells > bestCells) {
      bestCells = cells;
      best = i;
    }
  });
  return best;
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
    const app = new App(canvas, puzzleCatalog, pickStartIndex(puzzleCatalog));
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

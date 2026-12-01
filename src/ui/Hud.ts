import type { GameStatus, Tool } from '../logic/types';

export interface HudStats {
  lives: number;
  maxLives: number;
  toChisel: number;
  chiseled: number;
  cellCount: number;
  tool: Tool;
}

/** The three line clues through the cube under the pointer. */
export interface HudHover {
  cell: { x: number; y: number; z: number };
  /** Cubes still standing in each of the three lines, and the clue target. */
  v: { standing: number; clue: number };
  x: { standing: number; clue: number };
  z: { standing: number; clue: number };
  kept: boolean;
}

export interface OverlayContent {
  kind: 'won' | 'lost';
  eyebrow: string;
  title: string;
  body: string;
  nextLabel: string;
  showNext: boolean;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id} in index.html`);
  return node as T;
}

/**
 * DOM overlay for everything that is not the block. Kept deliberately dumb: it
 * renders the state it is given and forwards button presses to callbacks.
 */
export class Hud {
  onPrev: () => void = () => {};
  onNext: () => void = () => {};
  onRestart: () => void = () => {};
  onToggleTool: () => void = () => {};
  onAgain: () => void = () => {};

  private readonly nameEl = el('puzzle-name');
  private readonly metaEl = el('puzzle-meta');
  private readonly livesEl = el('lives');
  private readonly toChiselEl = el('to-chisel');
  private readonly progressEl = el('progress');
  private readonly progressBar = this.progressEl.parentElement as HTMLElement;
  private readonly toolButton = el<HTMLButtonElement>('btn-tool');
  private readonly toolLabel = el('tool-label');
  private readonly readoutEl = el('readout');
  private readonly toastEl = el('toast');
  private toastTimer: number | null = null;
  private readonly overlayEl = el('overlay');
  private readonly overlayCard = this.overlayEl.querySelector('.card') as HTMLElement;
  private readonly overlayEyebrow = el('overlay-eyebrow');
  private readonly overlayTitle = el('overlay-title');
  private readonly overlayBody = el('overlay-body');
  private readonly againButton = el<HTMLButtonElement>('btn-again');
  private readonly continueButton = el<HTMLButtonElement>('btn-continue');

  private shownLives = -1;

  constructor() {
    el<HTMLButtonElement>('btn-prev').addEventListener('click', () => this.onPrev());
    el<HTMLButtonElement>('btn-next').addEventListener('click', () => this.onNext());
    el<HTMLButtonElement>('btn-restart').addEventListener('click', () => this.onRestart());
    this.toolButton.addEventListener('click', () => this.onToggleTool());
    this.againButton.addEventListener('click', () => this.onAgain());
    this.continueButton.addEventListener('click', () => this.onNext());
  }

  setPuzzle(name: string, index: number, total: number, size: { w: number; h: number; d: number }): void {
    this.hideToast();
    this.nameEl.textContent = name;
    this.metaEl.textContent =
      `No. ${index + 1} of ${total} · ${size.w}×${size.h}×${size.d}`;
    this.hideOverlay();
  }

  setStats(stats: HudStats): void {
    if (stats.lives !== this.shownLives) {
      this.renderLives(stats.lives, stats.maxLives);
      this.shownLives = stats.lives;
    }

    this.toChiselEl.textContent = String(stats.toChisel);

    const pct = stats.cellCount === 0 ? 0 : (stats.chiseled / stats.cellCount) * 100;
    this.progressEl.style.width = `${Math.min(100, pct).toFixed(1)}%`;
    this.progressBar.setAttribute('aria-valuenow', pct.toFixed(0));

    this.toolButton.dataset.tool = stats.tool;
    this.toolLabel.textContent = stats.tool === 'chisel' ? 'Chisel' : 'Brush';
    this.toolButton.title =
      stats.tool === 'chisel'
        ? 'Chisel breaks cubes. Click to switch to the brush (X).'
        : 'Brush marks keeps. Click to switch to the chisel (X).';
  }

  private renderLives(lives: number, maxLives: number): void {
    this.livesEl.replaceChildren();
    for (let i = 0; i < maxLives; i++) {
      const pip = document.createElement('span');
      pip.className = i < lives ? 'life' : 'life life--spent';
      this.livesEl.append(pip);
    }
    this.livesEl.setAttribute('aria-label', `${lives} of ${maxLives} lives left`);
  }

  setHover(hover: HudHover | null): void {
    if (!hover) {
      this.readoutEl.textContent = 'Point at a cube to see its lines.';
      return;
    }
    const { cell, v, x, z, kept } = hover;
    const line = (label: string, l: { standing: number; clue: number }) =>
      `${label} <strong>${l.standing}</strong>/${l.clue}`;
    const note = kept ? ' · <span class="kept">keep</span>' : '';
    this.readoutEl.innerHTML =
      `(${cell.x + 1}, ${cell.y + 1}, ${cell.z + 1}) · ` +
      line('row', x) + ' · ' + line('col', z) + ' · ' + line('depth', v) + note;
  }

  /** Brief message above the readout, for feedback that must not be missed. */
  toast(message: string, kind: 'error' | 'good' = 'error'): void {
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastEl.textContent = message;
    this.toastEl.dataset.kind = kind;
    this.toastEl.hidden = false;
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
      this.toastTimer = null;
    }, 2600);
  }

  hideToast(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastEl.hidden = true;
  }

  showOverlay(content: OverlayContent): void {
    this.overlayCard.classList.toggle('card--lost', content.kind === 'lost');
    this.overlayEyebrow.textContent = content.eyebrow;
    this.overlayTitle.textContent = content.title;
    this.overlayBody.textContent = content.body;
    this.continueButton.textContent = content.nextLabel;
    this.continueButton.hidden = !content.showNext;
    this.overlayEl.hidden = false;
  }

  hideOverlay(): void {
    this.overlayEl.hidden = true;
  }

  get overlayVisible(): boolean {
    return !this.overlayEl.hidden;
  }
}

/** Human-readable win/lose copy, kept out of the app loop. */
export function overlayFor(
  status: GameStatus,
  options: { name: string; moves: number; lives: number; maxLives: number; hasNext: boolean },
): OverlayContent | null {
  if (status === 'playing') return null;
  if (status === 'won') {
    const lives =
      options.lives === options.maxLives
        ? 'No lives lost.'
        : `${options.lives} of ${options.maxLives} lives left.`;
    return {
      kind: 'won',
      eyebrow: 'Shape revealed',
      title: options.name,
      body: `Carved in ${options.moves} moves. ${lives}`,
      nextLabel: 'Next puzzle',
      showNext: options.hasNext,
    };
  }
  return {
    kind: 'lost',
    eyebrow: 'Out of lives',
    title: 'The chisel slipped',
    body: 'That cube was part of the sculpture. Start over and carve again.',
    nextLabel: 'Next puzzle',
    showNext: options.hasNext,
  };
}

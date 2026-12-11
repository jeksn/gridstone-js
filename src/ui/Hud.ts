import type { GameStatus, Tool } from '../logic/types';
import type { WorldInfo } from '../logic/worlds';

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
  primaryLabel: string;
  showPrimary: boolean;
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
  onLevels: () => void = () => {};
  onRestart: () => void = () => {};
  /** Pick a tool outright, from the two visible tool buttons. */
  onSelectTool: (tool: Tool) => void = () => {};
  /** Swap between totals and run patterns on the cube faces. */
  onToggleClues: () => void = () => {};
  /** The overlay's main button: next puzzle, or another go after a loss. */
  onPrimary: () => void = () => {};
  /** Open the rules dialog. */
  onHelp: () => void = () => {};
  private readonly worldLabel = el('world-label');
  private readonly nameEl = el('puzzle-name');
  private readonly metaEl = el('puzzle-meta');
  private readonly livesEl = el('lives');
  private readonly toChiselEl = el('to-chisel');
  private readonly progressEl = el('progress');
  private readonly progressBar = this.progressEl.parentElement as HTMLElement;
  private readonly toolButtons: HTMLButtonElement[] = [
    el<HTMLButtonElement>('btn-tool-chisel'),
    el<HTMLButtonElement>('btn-tool-brush'),
  ];
  private readonly cluesButton = el<HTMLButtonElement>('btn-clues');
  private readonly cluesModeEl = el('clues-mode');
  private readonly readoutEl = el('readout');
  private readonly toastEl = el('toast');
  private toastTimer: number | null = null;
  private readonly overlayEl = el('overlay');
  private readonly overlayCard = this.overlayEl.querySelector('.card') as HTMLElement;
  private readonly overlayEyebrow = el('overlay-eyebrow');
  private readonly overlayTitle = el('overlay-title');
  private readonly overlayBody = el('overlay-body');
  private readonly primaryButton = el<HTMLButtonElement>('btn-primary');

  private shownLives = -1;

  constructor() {
    el<HTMLButtonElement>('btn-levels').addEventListener('click', () => this.onLevels());
    el<HTMLButtonElement>('btn-levels-2').addEventListener('click', () => this.onLevels());
    el<HTMLButtonElement>('btn-help').addEventListener('click', () => this.onHelp());
    el<HTMLButtonElement>('btn-restart').addEventListener('click', () => this.onRestart());
    for (const button of this.toolButtons) {
      // Select, never toggle: pressing the tool that is already up must leave it
      // up, otherwise the two visible buttons disagree with what they look like.
      button.addEventListener('click', () => {
        const tool = button.dataset.tool;
        if (tool === 'chisel' || tool === 'brush') this.onSelectTool(tool);
      });
    }
    this.cluesButton.addEventListener('click', () => this.onToggleClues());
    this.primaryButton.addEventListener('click', () => this.onPrimary());
  }

  setPuzzle(
    name: string,
    index: number,
    total: number,
    size: { w: number; h: number; d: number },
    world: WorldInfo,
  ): void {
    this.hideToast();
    this.worldLabel.textContent = world.name;
    this.nameEl.textContent = name;
    this.metaEl.textContent =
      `Sculpture ${index + 1} of ${total} · ${size.w}×${size.h}×${size.d}`;
    this.hideOverlay();
  }

  /** Show which way the faces are currently labelled. */
  setClueMode(mode: 'total' | 'runs'): void {
    const runs = mode === 'runs';
    this.cluesModeEl.textContent = runs ? 'Runs' : 'Totals';
    this.cluesButton.dataset.mode = mode;
    this.cluesButton.setAttribute('aria-pressed', runs ? 'true' : 'false');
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

    // Both buttons stay visible; only the active one is pressed, so the swapped
    // tool is announced by the switch position rather than by a renamed label.
    for (const button of this.toolButtons) {
      const active = button.dataset.tool === stats.tool;
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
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
      this.readoutEl.textContent = 'Point at a cube to read its lines.';
      return;
    }
    const { cell, v, x, z, kept } = hover;
    // "standing / needed", the same pair the number on the face asks you to
    // compare. A line that matches gets a tick: that deduction is finished.
    const line = (label: string, l: { standing: number; clue: number }) => {
      const done = l.standing === l.clue;
      return `${label} <strong>${l.standing}</strong>/${l.clue}${done ? ' <span class="done">✓</span>' : ''}`;
    };
    const note = kept ? ' · <span class="kept">keep</span>' : '';
    this.readoutEl.innerHTML =
      `Cube (${cell.x + 1}, ${cell.y + 1}, ${cell.z + 1}) · ` +
      line('row', x) + ' · ' + line('column', z) + ' · ' + line('depth', v) + note;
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
    }, 3200);
  }

  hideToast(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastEl.hidden = true;
  }

  showOverlay(content: OverlayContent): void {
    const won = content.kind === 'won';
    // A win is a display piece: the card sits at the bottom and the camera keeps
    // working. A loss is still a modal because the run is over.
    this.overlayEl.classList.toggle('overlay--won', won);
    this.overlayEl.parentElement?.classList.toggle('is-won', won);
    this.overlayCard.setAttribute('aria-modal', won ? 'false' : 'true');
    this.overlayCard.classList.toggle('card--lost', content.kind === 'lost');
    this.overlayEyebrow.textContent = content.eyebrow;
    this.overlayTitle.textContent = content.title;
    this.overlayBody.textContent = content.body;
    this.primaryButton.textContent = content.primaryLabel;
    this.primaryButton.hidden = !content.showPrimary;
    this.overlayEl.hidden = false;
  }

  hideOverlay(): void {
    this.overlayEl.hidden = true;
    this.overlayEl.classList.remove('overlay--won');
    this.overlayEl.parentElement?.classList.remove('is-won', 'is-lost');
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
      body: `Carved in ${options.moves} moves. ${lives} Drag the sculpture to turn it around.`,
      primaryLabel: 'Next puzzle',
      showPrimary: options.hasNext,
    };
  }
  return {
    kind: 'lost',
    eyebrow: 'Out of lives',
    title: 'The chisel slipped',
    body: 'That cube was part of the sculpture. Start over and carve again.',
    primaryLabel: 'Try again',
    showPrimary: true,
  };
}

import { WORLDS, worldRank, type WorldId } from '../logic/worlds';

export interface MenuEntry {
  index: number;
  id: string;
  /** Hidden until the puzzle has been solved, as in the original game. */
  name: string;
  size: { w: number; h: number; d: number };
  solved: boolean;
  /** Fewest moves so far, when solved. */
  best: number | null;
  world: WorldId;
}

interface WorldBucket {
  id: WorldId;
  entries: MenuEntry[];
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id} in index.html`);
  return node as T;
}

/**
 * A deterministic 4x4 pixel glyph for a level card.
 *
 * It is a fingerprint of the puzzle id, not a picture of the sculpture: the
 * silhouette stays hidden until the solve, but every card still has a face of its
 * own instead of a row of identical "???" tiles. Same id, same glyph, forever.
 */
function glyphFor(id: string): boolean[] {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bits: boolean[] = [];
  for (let i = 0; i < 16; i++) {
    // Mirror the left two columns onto the right two so the glyph reads as a
    // tiny sprite rather than as noise.
    if (i % 4 > 1) {
      bits.push(bits[i - 2] ?? false);
      continue;
    }
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    bits.push((hash & 0x100) !== 0);
  }
  return bits;
}

/**
 * The start screen: title, world tabs, the puzzle picker and progress.
 *
 * The controls legend lives in its own help dialog now, so this screen is about
 * choosing where to go rather than reading a manual. Shape names stay hidden
 * until a puzzle is solved — the reveal is the payoff, matching the original
 * game — so an unsolved card shows its glyph, number and size instead.
 */
export class Menu {
  onSelect: (index: number) => void = () => {};
  onContinue: () => void = () => {};
  onHelp: () => void = () => {};
  /** The selected world changed, so the scene behind the menu can follow. */
  onWorldChange: (world: WorldId) => void = () => {};

  private readonly root = el('menu');
  private readonly grid = el('menu-grid');
  private readonly worldsEl = el('menu-worlds');
  private readonly worldName = el('world-name');
  private readonly worldTagline = el('world-tagline');
  private readonly worldBlurb = el('world-blurb');
  private readonly worldCount = el('world-count');
  private readonly continueButton = el<HTMLButtonElement>('menu-continue');
  private readonly progressLine = el('menu-progress');
  private readonly progressFill = el('menu-progress-fill');

  private buckets: WorldBucket[] = [];
  private selected: WorldId | null = null;
  private current = 0;

  constructor() {
    this.continueButton.addEventListener('click', () => this.onContinue());
    el<HTMLButtonElement>('menu-help').addEventListener('click', () => this.onHelp());
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(entries: MenuEntry[], current: number): void {
    this.buckets = this.group(entries);

    const currentEntry = entries[current];
    this.current = current;
    // Opening the menu lands on the world the player is in; Escape from a puzzle
    // then feels like stepping back, not like being sent home.
    this.selected =
      currentEntry?.world ?? this.buckets[0]?.id ?? 'workshop';
    this.renderWorlds();
    this.renderWorld();

    const solved = entries.filter((e) => e.solved).length;
    this.progressLine.textContent =
      solved === 0
        ? `${entries.length} sculptures to carve`
        : `${solved} of ${entries.length} sculptures carved`;
    this.progressFill.style.width =
      entries.length === 0 ? '0%' : `${(solved / entries.length) * 100}%`;

    const label = currentEntry?.solved ? 'Play again' : 'Continue';
    this.continueButton.textContent =
      currentEntry ? `${label} · No. ${currentEntry.index + 1}` : label;

    this.root.hidden = false;
    this.continueButton.focus({ preventScroll: true });
  }

  close(): void {
    this.root.hidden = true;
  }

  /** Group entries by world, preserving catalogue order inside each. */
  private group(entries: MenuEntry[]): WorldBucket[] {
    const map = new Map<WorldId, MenuEntry[]>();
    for (const entry of entries) {
      const list = map.get(entry.world);
      if (list) list.push(entry);
      else map.set(entry.world, [entry]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => worldRank(a) - worldRank(b))
      .map(([id, list]) => ({ id, entries: list }));
  }

  private get activeBucket(): WorldBucket | null {
    return this.buckets.find((b) => b.id === this.selected) ?? this.buckets[0] ?? null;
  }

  private renderWorlds(): void {
    this.worldsEl.replaceChildren();
    for (const bucket of this.buckets) {
      const info = WORLDS[bucket.id];
      const solved = bucket.entries.filter((e) => e.solved).length;
      const done = solved === bucket.entries.length;

      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'world-tab';
      tab.dataset.world = bucket.id;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', bucket.id === this.selected ? 'true' : 'false');
      if (done) tab.classList.add('world-tab--done');
      tab.addEventListener('click', () => {
        this.selected = bucket.id;
        this.renderWorlds();
        this.renderWorld();
      });

      const mark = document.createElement('span');
      mark.className = 'world-tab__no';
      mark.textContent = `0${worldRank(bucket.id) + 1}`;

      const name = document.createElement('span');
      name.className = 'world-tab__name';
      name.textContent = info.name;

      const count = document.createElement('span');
      count.className = 'world-tab__count';
      count.textContent = done ? '✓ clear' : `${solved}/${bucket.entries.length}`;

      tab.append(mark, name, count);
      this.worldsEl.append(tab);
    }
  }

  private renderWorld(): void {
    const bucket = this.activeBucket;
    this.grid.replaceChildren();
    if (!bucket) return;

    const info = WORLDS[bucket.id];
    const solved = bucket.entries.filter((e) => e.solved).length;
    this.worldName.textContent = info.name;
    this.worldTagline.textContent = info.tagline;
    this.worldBlurb.textContent = info.blurb;
    this.worldCount.textContent =
      solved === bucket.entries.length
        ? `All ${bucket.entries.length} sculptures carved`
        : `${solved} of ${bucket.entries.length} carved`;

    this.root.dataset.world = bucket.id;
    this.onWorldChange(bucket.id);
    for (const entry of bucket.entries) {
      this.grid.append(this.card(entry, bucket.id));
    }
  }

  private card(entry: MenuEntry, world: WorldId): HTMLButtonElement {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'level';
    card.dataset.index = String(entry.index);
    card.dataset.world = world;
    if (entry.solved) card.classList.add('level--solved');
    if (entry.index === this.current) card.classList.add('level--current');
    card.setAttribute(
      'aria-label',
      entry.solved
        ? `${WORLDS[world].name}, ${entry.name}, solved in ${entry.best} moves`
        : `${WORLDS[world].name}, level ${entry.index + 1}, ${entry.size.w} by ${entry.size.h} by ${entry.size.d}, unsolved`,
    );

    const glyph = document.createElement('span');
    glyph.className = 'level__glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyphFor(entry.id).forEach((on) => {
      const pixel = document.createElement('i');
      if (on) pixel.className = 'on';
      glyph.append(pixel);
    });

    const no = document.createElement('span');
    no.className = 'level__no';
    no.textContent = `No. ${entry.index + 1}`;

    const name = document.createElement('span');
    name.className = 'level__name';
    name.textContent = entry.solved ? entry.name : '???';

    const meta = document.createElement('span');
    meta.className = 'level__meta';
    const size = `${entry.size.w}×${entry.size.h}×${entry.size.d}`;
    meta.textContent = entry.solved && entry.best !== null ? `${size} · ${entry.best} moves` : size;

    card.append(glyph, no, name, meta);
    if (entry.solved) {
      const tick = document.createElement('span');
      tick.className = 'level__tick';
      tick.textContent = '✓';
      tick.setAttribute('aria-hidden', 'true');
      card.append(tick);
    }

    card.addEventListener('click', () => this.onSelect(entry.index));
    return card;
  }
}

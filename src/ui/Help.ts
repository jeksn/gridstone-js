function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id} in index.html`);
  return node as T;
}

/**
 * The rules card, in its own dialog.
 *
 * The start screen used to carry the whole controls legend, which made it read
 * like a manual instead of a title screen. Keeping the explanation here means it
 * is one click away while playing (and during the level select) without taking
 * up room on either.
 */
export class Help {
  private readonly root = el('help');
  private readonly panel = el('help-panel');
  private readonly closeButton = el<HTMLButtonElement>('help-close');
  private lastFocus: HTMLElement | null = null;

  constructor() {
    this.closeButton.addEventListener('click', () => this.close());
    // Clicking the dimmed backdrop closes; clicking the card itself does not.
    this.root.addEventListener('pointerdown', (event) => {
      if (event.target === this.root) this.close();
    });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(): void {
    if (!this.root.hidden) return;
    this.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.root.hidden = false;
    // Start at the top and keep focus on the panel: focusing the bottom button
    // would scroll a phone-sized dialog past its own heading.
    this.root.scrollTop = 0;
    this.panel.focus({ preventScroll: true });
  }

  close(): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.lastFocus?.focus();
    this.lastFocus = null;
  }
}

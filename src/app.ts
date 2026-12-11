import { CarveGame } from './logic/game';
import { CubePuzzle } from './logic/puzzle';
import { Progress } from './logic/progress';
import type { CellPos, PuzzleJson, Tool } from './logic/types';
import { WORLDS, type WorldId } from './logic/worlds';
import { BlockView, type PickResult } from './render/BlockView';
import { ClueNumbers, type ClueMode } from './render/ClueNumbers';
import { PointerInput } from './render/PointerInput';
import { Stage } from './render/Stage';
import { Help } from './ui/Help';
import { Hud, overlayFor, type HudHover } from './ui/Hud';
import { SliceHandles, type SliceAxis, type SliceState } from './render/SliceHandles';
import { Menu, type MenuEntry } from './ui/Menu';
import { Scene } from './ui/Scene';

/**
 * Wires the pure rules to the three.js view and the DOM chrome.
 *
 * This is the only place that knows about all the layers. It holds no rules of
 * its own: every decision about a move is a `CarveGame` call, and everything
 * visual is derived from the board afterwards.
 */
export class App {
  private readonly canvas: HTMLCanvasElement;
  private readonly catalog: PuzzleJson[];
  private readonly stage: Stage;
  private readonly hud = new Hud();
  private readonly menu = new Menu();
  private readonly help = new Help();
  private readonly scene = new Scene();
  private readonly progress = new Progress();
  private readonly pointer: PointerInput;

  private block: BlockView | null = null;
  private numbers: ClueNumbers | null = null;
  private game!: CarveGame;
  private index = 0;
  private hovered: PickResult | null = null;
  private overlayShown = false;
  /** True while a press-drag stroke is sweeping across the block. */
  private stroking = false;
  /** The paint value a brush stroke applies to every cube it crosses. */
  private strokePaint: boolean | null = null;
  /** Lines completed during the current stroke, reported when it ends. */
  private strokePainted = 0;
  /** Space held: the drag orbits instead of carving, even on the block. */
  private orbitHeld = false;
  /** Totals or run patterns on the faces. */
  private clueMode: ClueMode = 'total';
  /**
   * Slice view: cells with a coordinate below these counts are visible. Full
   * depth is the normal board; reducing a count hides layers from the + side so
   * the cut face can be seen and chiselled. This is a view filter, not a rule.
   */
  private slice: SliceState = { x: 0, y: 0, z: 0 };
  /** Large DOM grips projected onto the block's three cut faces. */
  private handles: SliceHandles | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    catalog: PuzzleJson[],
    startIndex = 0,
    options: { clueMode?: ClueMode } = {},
  ) {
    if (catalog.length === 0) throw new Error('no puzzles to play');
    this.clueMode = options.clueMode ?? 'total';
    this.canvas = canvas;
    this.catalog = catalog;
    this.stage = new Stage(canvas);

    this.pointer = new PointerInput({
      canvas,
      camera: this.stage.camera,
      pick: (raycaster) => this.block?.pick(raycaster) ?? null,
      onHover: (hit) => this.handleHover(hit),
      onStroke: (hit, first) => this.handleStroke(hit, first),
      onStrokeEnd: () => this.handleStrokeEnd(),
      onOther: (hit) => this.handleOther(hit),
      wantsStroke: (event) => this.wantsStroke(event),
      onClaimsDrag: (claims) => this.stage.setDragOrbits(!claims),
    });

    this.hud.onLevels = () => this.openMenu();
    this.hud.onRestart = () => this.restart();
    this.hud.onSelectTool = (tool) => this.selectTool(tool);
    this.hud.onToggleClues = () => this.toggleClues();
    this.hud.onPrimary = () => this.handleOverlayPrimary();
    this.hud.onHelp = () => this.help.open();

    this.menu.onSelect = (index) => this.play(index);
    this.menu.onContinue = () => this.play(this.index);
    this.menu.onHelp = () => this.help.open();
    this.menu.onWorldChange = (world) => this.previewWorld(world);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.load(startIndex);
    this.openMenu();
  }

  start(): void {
    this.stage.renderer.setAnimationLoop(() => {
      this.stage.render();
      // DOM grips are projected from world points, so they must follow the
      // camera every frame (orbit damping, resize, zoom).
      this.handles?.update();
    });
  }

  // --------------------------------------------------------------- puzzles

  private load(index: number): void {
    const wrapped = ((index % this.catalog.length) + this.catalog.length) % this.catalog.length;
    const json = this.catalog[wrapped];
    const puzzle = CubePuzzle.fromJson(json);
    const world = WORLDS[json.world];

    if (this.block) {
      this.stage.scene.remove(this.block.mesh, this.block.faceGlow);
      this.block.dispose();
    }
    if (this.numbers) {
      this.stage.scene.remove(this.numbers.object3d);
      this.numbers.dispose();
    }

    // The tool follows the player between puzzles.
    const tool: Tool = this.game?.tool ?? 'chisel';
    this.game = new CarveGame(puzzle, { strict: true, maxLives: 3, tool });
    this.index = wrapped;
    this.overlayShown = false;
    this.hovered = null;
    this.canvas.parentElement?.classList.remove('is-won', 'is-lost');
    this.slice = { x: puzzle.w, y: puzzle.h, z: puzzle.d };

    // Both surfaces are seen at grazing angles as the block turns, so both get
    // the renderer's best filtering rather than a guess.
    const anisotropy = this.stage.renderer.capabilities.getMaxAnisotropy();
    this.handles?.dispose();
    this.handles = null;
    this.block = new BlockView(puzzle, anisotropy);
    this.numbers = new ClueNumbers(puzzle, anisotropy, this.clueMode);
    this.hud.setClueMode(this.clueMode);
    this.stage.scene.add(this.block.mesh, this.block.faceGlow, this.numbers.object3d);
    this.stage.fitBlock(puzzle.w, puzzle.h, puzzle.d);
    this.block.sync(this.game.board, this.isVisible);
    this.numbers.sync(this.game.board, this.isVisible);
    const container = this.canvas.parentElement;
    if (container) {
      this.handles = new SliceHandles({
        container,
        canvas: this.canvas,
        camera: this.stage.camera,
        dims: { w: puzzle.w, h: puzzle.h, d: puzzle.d },
        slice: this.slice,
        onChange: (axis, value) => this.setSliceValue(axis, value),
        onReset: (axis) => this.resetSliceAxis(axis),
      });
    }

    this.hud.setPuzzle(puzzle.name, wrapped, this.catalog.length, {
      w: puzzle.w,
      h: puzzle.h,
      d: puzzle.d,
    }, world);
    this.previewWorld(world.id);
    this.pointer.resetHover();
    this.updateStats();
  }

  /** Start a puzzle from the menu. */
  private play(index: number): void {
    this.load(index);
    this.closeMenu();
  }

  /** Swap the world without touching the puzzle: the level select previews worlds. */
  private previewWorld(world: WorldId): void {
    this.scene.setWorld(world);
    this.stage.setWorld(world);
    document.getElementById('app')?.setAttribute('data-world', world);
  }

  private nextPuzzle(): void {
    this.load(this.index + 1);
  }

  private restart(): void {
    this.game.reset();
    this.slice = this.fullSlice();
    this.block?.setRevealed(false);
    this.block?.sync(this.game.board, this.isVisible);
    this.numbers?.setVisible(true);
    this.numbers?.sync(this.game.board, this.isVisible);
    this.handles?.setSlice(this.slice);
    this.pointer.resetHover();
    this.hud.hideOverlay();
    this.overlayShown = false;
    this.updateStats();
  }

  // ------------------------------------------------------------------ menu

  private menuEntries(): MenuEntry[] {
    return this.catalog.map((json, index) => ({
      index,
      id: json.id,
      name: json.name,
      size: json.size,
      solved: this.progress.isSolved(json.id),
      best: this.progress.recordOf(json.id)?.moves ?? null,
      world: json.world,
    }));
  }

  private openMenu(): void {
    this.help.close();
    this.hud.hideOverlay();
    this.hud.hideToast();
    this.pointer.resetHover();
    this.overlayShown = false;
    this.canvas.parentElement?.classList.add('is-menu');
    // Let the block drift behind the title screen.
    this.stage.controls.autoRotate = true;
    this.menu.open(this.menuEntries(), this.index);
  }

  private closeMenu(): void {
    this.stage.controls.autoRotate = false;
    this.menu.close();
    this.canvas.parentElement?.classList.remove('is-menu');
    // A world tab may have been previewed while the menu was open.
    this.previewWorld(this.catalog[this.index]?.world ?? 'workshop');
    // Opening the menu took the result card down; if the run had already ended,
    // put it back when the player steps back into the sculpture.
    if (this.game.status !== 'playing') this.maybeShowOverlay();
  }

  // ----------------------------------------------------------------- input

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey) return;

    const helpKey = event.key.toLowerCase() === 'h';
    if (this.help.isOpen) {
      // The rules card owns the keyboard while it is up; Escape and H close it.
      if (event.key === 'Escape' || helpKey) {
        this.help.close();
        event.preventDefault();
      }
      return;
    }

    if (helpKey) {
      this.help.open();
      event.preventDefault();
      return;
    }

    if (event.key === 'Escape') {
      if (this.menu.isOpen) this.closeMenu();
      else this.openMenu();
      event.preventDefault();
      return;
    }

    // While the title screen is up it owns the keyboard.
    if (this.menu.isOpen) return;

    // Slice grips: S moves focus to the next grip, 0 restores all layers.
    if (event.key === '0') {
      this.resetSlice();
      event.preventDefault();
      return;
    }
    if (event.key.toLowerCase() === 's') {
      this.handles?.focusNext();
      event.preventDefault();
      return;
    }

    if (event.key === ' ' || event.key === 'Alt') {
      // Hold to turn the block with a drag that starts on the block itself.
      this.setOrbitHeld(true);
      event.preventDefault();
      return;
    }

    // Arrow keys turn the block, so a keyboard player can walk round it. Shift
    // gives a nudge for lining a face up square to the camera.
    const step = event.shiftKey ? Math.PI / 36 : Math.PI / 8;
    switch (event.key) {
      case 'ArrowLeft':
        this.stage.orbitBy(-step, 0);
        break;
      case 'ArrowRight':
        this.stage.orbitBy(step, 0);
        break;
      case 'ArrowUp':
        this.stage.orbitBy(0, -step);
        break;
      case 'ArrowDown':
        this.stage.orbitBy(0, step);
        break;
      default:
        switch (event.key.toLowerCase()) {
          case 'x':
            this.toggleTool();
            break;
          case '1':
            this.selectTool('chisel');
            break;
          case '2':
            this.selectTool('brush');
            break;
          case 'r':
            this.restart();
            break;
          case 'f':
            this.reframe();
            break;
          default:
            return;
        }
    }
    event.preventDefault();
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (event.key === ' ' || event.key === 'Alt') this.setOrbitHeld(false);
  };

  /** Remember that the camera has the drag, and say so with the cursor. */
  private setOrbitHeld(held: boolean): void {
    if (this.orbitHeld === held) return;
    this.orbitHeld = held;
    this.canvas.classList.toggle('is-targeting', !held && this.hovered !== null);
  }

  /** Put the block back to a comfortable three-quarter view. */
  private reframe(): void {
    const { w, h, d } = this.game.puzzle;
    this.stage.fitBlock(w, h, d);
  }

  // ----------------------------------------------------------------- slice

  /** The unsliced state: every layer visible on every axis. */
  private fullSlice(): SliceState {
    const { w, h, d } = this.game.puzzle;
    return { x: w, y: h, z: d };
  }

  /** A cell is visible when it is on the kept side of every slice plane. */
  private readonly isVisible = (x: number, y: number, z: number): boolean =>
    x < this.slice.x && y < this.slice.y && z < this.slice.z;

  /** A grip moved one axis; clamp, store, rebuild the view. */
  private setSliceValue(axis: SliceAxis, value: number): void {
    if (this.game.status !== 'playing') return;
    const { w, h, d } = this.game.puzzle;
    const max = axis === 'x' ? w : axis === 'y' ? h : d;
    const next = Math.max(1, Math.min(max, Math.round(value)));
    if (next === this.slice[axis]) return;
    this.slice[axis] = next;
    this.refreshSlice();
  }

  /** Double-click on a grip restores that one axis. */
  private resetSliceAxis(axis: SliceAxis): void {
    if (this.game.status !== 'playing') return;
    const { w, h, d } = this.game.puzzle;
    const full = axis === 'x' ? w : axis === 'y' ? h : d;
    if (this.slice[axis] === full) return;
    this.slice[axis] = full;
    this.refreshSlice();
  }

  private resetSlice(): void {
    if (this.game.status !== 'playing') return;
    this.slice = this.fullSlice();
    this.refreshSlice();
  }

  /** Rebuild the two views from the board and the current slice. */
  private refreshSlice(): void {
    if (!this.block || !this.numbers) return;
    this.block.sync(this.game.board, this.isVisible);
    this.numbers.sync(this.game.board, this.isVisible);
    this.handles?.setSlice(this.slice);
    this.pointer.resetHover();
    this.block.setHover(null);
    this.renderReadout();
  }

  private toggleTool(): void {
    this.game.toggleTool();
    this.updateStats();
    this.renderReadout();
  }

  /** Choose a tool from the HUD. Picking the one already up changes nothing. */
  private selectTool(tool: Tool): void {
    if (this.game.tool === tool) return;
    this.game.setTool(tool);
    this.updateStats();
    this.renderReadout();
  }

  /**
   * Swap the face clues between the line total and the nonogram run pattern.
   * Rebuilt rather than repainted: the clue meshes are one per distinct label, so
   * changing every label means a new set of meshes, and there are only a handful.
   */
  private toggleClues(): void {
    this.clueMode = this.clueMode === 'total' ? 'runs' : 'total';
    this.hud.setClueMode(this.clueMode);

    if (!this.numbers) return;
    this.stage.scene.remove(this.numbers.object3d);
    this.numbers.dispose();
    this.numbers = new ClueNumbers(this.game.puzzle, this.anisotropy(), this.clueMode);
    this.stage.scene.add(this.numbers.object3d);
    this.numbers.sync(this.game.board, this.isVisible);
    this.numbers.setVisible(this.game.status !== 'won');
    this.renderReadout();
  }

  private anisotropy(): number {
    return this.stage.renderer.capabilities.getMaxAnisotropy();
  }

  /**
   * Primary action uses the selected tool; secondary uses the other one. That
   * keeps a single press honest — you never have to change modes to undo a
   * misread line.
   */
  private handleOther(hit: PickResult): void {
    const game = this.game;
    if (this.menu.isOpen || this.help.isOpen || game.status !== 'playing') return;

    const cell: CellPos = hit.cell;
    const tool: Tool = game.tool === 'chisel' ? 'brush' : 'chisel';
    if (tool === 'brush') {
      const result = game.brush(cell.x, cell.y, cell.z);
      if (!result.ok) return;
      this.block?.syncOne(game.board, cell);
      this.renderReadout();
      return;
    }

    const result = game.chisel(cell.x, cell.y, cell.z);
    if (!result.ok) return;
    if (result.wrong) {
      this.refuseChisel(cell);
      return;
    }
    this.afterChisel(result.solved, result.autoPainted);
  }

  /**
   * One cube of a tool stroke. A drag across the block applies the tool to every
   * cube it crosses, which is how the stylus version works: sweeping a row is
   * how you clear it.
   *
   * Under strict rules a refused chisel ends the stroke and takes one life, not
   * one per cube the sweep had left — the original charged per stroke, and a
   * stroke that hits the sculpture stops there anyway.
   */
  private handleStroke(hit: PickResult, first: boolean): void {
    const game = this.game;
    if (this.menu.isOpen || this.help.isOpen || game.status !== 'playing') return;
    this.stroking = true;
    if (first) this.strokePainted = 0;

    const { x, y, z } = hit.cell;

    if (game.tool === 'brush') {
      // The first cube decides: the whole sweep paints or unpaints. Toggling per
      // cube would flip painted cubes back off as the drag crossed them.
      if (first) this.strokePaint = !game.board.isPainted(x, y, z);
      const result = game.brush(x, y, z, this.strokePaint ?? undefined);
      if (!result.ok) return;
      this.block?.syncOne(game.board, hit.cell);
      this.updateStats();
      return;
    }

    const result = game.chisel(x, y, z);
    if (!result.ok) return;
    if (result.wrong) {
      this.refuseChisel(hit.cell);
      return;
    }
    this.afterChisel(result.solved, result.autoPainted);
  }

  private handleStrokeEnd(): void {
    this.stroking = false;
    this.strokePaint = null;
    this.pointer.resetHover();
    const painted = this.strokePainted;
    this.strokePainted = 0;
    // A stroke that ended the run has no line report to make; the result card
    // owns the screen now, and a stale toast would surface on the next restart.
    if (painted === 0 || this.game.status !== 'playing') return;
    this.hud.toast(
      painted === 1
        ? 'Line complete — its cubes are marked as keeps.'
        : `${painted} lines complete — their cubes are marked as keeps.`,
      'good',
    );
  }

  /** A chisel hit the sculpture: flash it, say so, end the stroke. */
  private refuseChisel(cell: CellPos): void {
    const game = this.game;
    // End the stroke first: ending it drops the hover highlight, and flashing
    // before that would have the red wiped off the cube on the same frame.
    this.pointer.endStroke();
    this.block?.flashCell(cell);
    this.hud.toast(
      `That cube is part of the sculpture${game.lives === 1 ? ' — last life' : ' — life lost'}.`,
    );
    this.updateStats();
    this.maybeShowOverlay();
  }

  /** Shared aftermath of an accepted chisel. */
  private afterChisel(solved: boolean, autoPainted: number): void {
    const game = this.game;
    // A win always reveals the whole sculpture, even if a slice was active when
    // the last cube came away. Reset before syncing so the reveal sees every
    // remaining cube.
    if (solved) this.slice = this.fullSlice();
    // The instance list changed, so rebuild the block and its numbers.
    this.block?.sync(game.board, this.isVisible);
    this.numbers?.sync(game.board, this.isVisible);
    this.strokePainted += autoPainted > 0 ? 1 : 0;

    if (solved) {
      // Clean reveal: the sculpture, no annotations. The card that follows is a
      // bottom strip, not a modal, so the camera stays usable while it is up.
      this.numbers?.setVisible(false);
      this.block?.setRevealed(true);
      this.handles?.setSlice(this.slice);
      this.hovered = null;
      this.pointer.resetHover();
      this.block?.setHover(null);
      this.canvas.classList.remove('is-targeting');
      this.hud.hideToast();
      this.progress.recordSolve(game.puzzle.id, game.moves);
    }

    this.updateStats();
    this.maybeShowOverlay();
  }

  /** A press may carve unless a modifier or the game state says otherwise. */
  private wantsStroke(event: PointerEvent): boolean {
    if (this.menu.isOpen || this.help.isOpen || this.game.status !== 'playing') return false;
    if (this.orbitHeld || event.altKey) return false;
    return true;
  }

  private handleHover(hit: PickResult | null): void {
    // Mid-sweep the pointer is a tool, not a cursor: chasing it with a highlight
    // would leave the frame flickering over cubes the stroke just removed.
    if (this.menu.isOpen || this.help.isOpen || this.stroking) return;
    // A finished or failed run is a camera-only sculpture; no target ring. Still
    // honour a null hit so ending a stroke clears the last highlight.
    if (this.game.status !== 'playing') {
      if (hit === null) {
        this.hovered = null;
        this.canvas.classList.remove('is-targeting');
        this.block?.setHover(null);
        this.hud.setHover(null);
      }
      return;
    }
    this.hovered = hit;
    // A cube under the pointer is the only place a press does something, so say
    // so with the cursor instead of leaving a permanent crosshair everywhere.
    this.canvas.classList.toggle('is-targeting', hit !== null && !this.orbitHeld);
    this.block?.setHover(hit);
    this.renderReadout();
  }

  private handleOverlayPrimary(): void {
    if (this.game.status === 'lost') {
      this.restart();
      return;
    }
    this.hud.hideOverlay();
    this.overlayShown = false;
    this.nextPuzzle();
  }

  // ------------------------------------------------------------------- hud

  private renderReadout(): void {
    const hit = this.hovered;
    if (!hit || !this.block) {
      this.hud.setHover(null);
      return;
    }
    const cell = hit.cell;
    const { board, puzzle } = this.game;
    if (!board.isPresent(cell.x, cell.y, cell.z)) {
      this.hud.setHover(null);
      return;
    }
    const hover: HudHover = {
      cell,
      // Remaining cubes in each line through this cube, against its clue.
      x: { standing: board.countLine('x', cell.y, cell.z), clue: puzzle.clueX(cell.y, cell.z) },
      z: { standing: board.countLine('z', cell.y, cell.x), clue: puzzle.clueZ(cell.x, cell.y) },
      v: { standing: board.countLine('v', cell.x, cell.z), clue: puzzle.clueV(cell.x, cell.z) },
      kept: board.isPainted(cell.x, cell.y, cell.z),
    };
    this.hud.setHover(hover);
  }

  private updateStats(): void {
    const game = this.game;
    this.hud.setStats({
      lives: game.lives,
      maxLives: game.maxLives,
      toChisel: game.cubesToChisel,
      chiseled: game.chiseled,
      cellCount: game.puzzle.cellCount,
      tool: game.tool,
    });
  }

  private maybeShowOverlay(): void {
    const content = overlayFor(this.game.status, {
      name: this.game.puzzle.name,
      moves: this.game.moves,
      lives: this.game.lives,
      maxLives: this.game.maxLives,
      hasNext: this.catalog.length > 1,
    });
    if (!content || this.overlayShown) return;
    this.overlayShown = true;
    this.hud.showOverlay(content);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.pointer.dispose();
    this.handles?.dispose();
    this.handles = null;
    if (this.block) {
      this.stage.scene.remove(this.block.mesh, this.block.faceGlow);
      this.block.dispose();
      this.block = null;
    }
    if (this.numbers) {
      this.stage.scene.remove(this.numbers.object3d);
      this.numbers.dispose();
      this.numbers = null;
    }
    this.stage.dispose();
    this.canvas.remove();
  }
}

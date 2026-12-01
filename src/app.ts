import { CarveGame } from './logic/game';
import { CubePuzzle } from './logic/puzzle';
import type { CellPos, PuzzleJson, Tool } from './logic/types';
import { BlockView } from './render/BlockView';
import { ClueNumbers } from './render/ClueNumbers';
import { PointerInput } from './render/PointerInput';
import { Stage } from './render/Stage';
import { Hud, overlayFor, type HudHover } from './ui/Hud';

/**
 * Wires the pure rules to the three.js view and the DOM HUD.
 *
 * This is the only place that knows about all three layers. It holds no rules
 * of its own: every decision about a move is a `CarveGame` call, and everything
 * visual is derived from the board afterwards.
 */
export class App {
  private readonly canvas: HTMLCanvasElement;
  private readonly catalog: PuzzleJson[];
  private readonly stage: Stage;
  private readonly hud = new Hud();
  private readonly pointer: PointerInput;

  private block: BlockView | null = null;
  private numbers: ClueNumbers | null = null;
  private game!: CarveGame;
  private index = 0;
  private hovered: CellPos | null = null;
  private overlayShown = false;

  constructor(canvas: HTMLCanvasElement, catalog: PuzzleJson[], startIndex = 0) {
    if (catalog.length === 0) throw new Error('no puzzles to play');
    this.canvas = canvas;
    this.catalog = catalog;
    this.stage = new Stage(canvas);

    this.pointer = new PointerInput({
      canvas,
      camera: this.stage.camera,
      pick: (raycaster) => this.block?.pick(raycaster) ?? null,
      onHover: (cell) => this.handleHover(cell),
      onPrimary: (cell) => this.handleAction(cell, false),
      onSecondary: (cell) => this.handleAction(cell, true),
    });

    this.hud.onPrev = () => this.step(-1);
    this.hud.onNext = () => this.step(1);
    this.hud.onRestart = () => this.restart();
    this.hud.onToggleTool = () => this.toggleTool();
    this.hud.onAgain = () => this.restart();

    window.addEventListener('keydown', this.onKeyDown);
    this.load(startIndex);
  }

  start(): void {
    this.stage.renderer.setAnimationLoop(() => this.stage.render());
  }

  // --------------------------------------------------------------- puzzles

  private load(index: number): void {
    const wrapped = ((index % this.catalog.length) + this.catalog.length) % this.catalog.length;
    const puzzle = CubePuzzle.fromJson(this.catalog[wrapped]);

    if (this.block) {
      this.stage.scene.remove(this.block.mesh, this.block.hoverOutline);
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

    this.block = new BlockView(puzzle);
    this.numbers = new ClueNumbers(puzzle);
    this.stage.scene.add(this.block.mesh, this.block.hoverOutline, this.numbers.object3d);
    this.stage.fitBlock(puzzle.w, puzzle.h, puzzle.d);
    this.block.sync(this.game.board);
    this.numbers.sync(this.game.board);

    this.hud.setPuzzle(puzzle.name, wrapped, this.catalog.length, {
      w: puzzle.w,
      h: puzzle.h,
      d: puzzle.d,
    });
    this.pointer.resetHover();
    this.updateStats();
  }

  private step(delta: number): void {
    this.load(this.index + delta);
  }

  private restart(): void {
    this.game.reset();
    this.block?.sync(this.game.board);
    this.numbers?.setVisible(true);
    this.numbers?.sync(this.game.board);
    this.pointer.resetHover();
    this.hud.hideOverlay();
    this.overlayShown = false;
    this.updateStats();
  }

  // ----------------------------------------------------------------- input

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    switch (event.key.toLowerCase()) {
      case 'x':
        this.toggleTool();
        break;
      case 'r':
        this.restart();
        break;
      case 'n':
      case 'arrowright':
        this.step(1);
        break;
      case 'p':
      case 'arrowleft':
        this.step(-1);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  private toggleTool(): void {
    this.game.toggleTool();
    this.updateStats();
    this.renderReadout();
  }

  /**
   * Primary action uses the selected tool; secondary uses the other one. That
   * keeps a single press honest — you never have to change modes to undo a
   * misread line.
   */
  private handleAction(cell: CellPos, secondary: boolean): void {
    const game = this.game;
    if (game.status !== 'playing') return;

    const other: Tool = game.tool === 'chisel' ? 'brush' : 'chisel';
    const tool = secondary ? other : game.tool;

    const result =
      tool === 'chisel' ? game.chisel(cell.x, cell.y, cell.z) : game.brush(cell.x, cell.y, cell.z);

    if (!result.ok) return;

    if (result.wrong) {
      // Refused: the cube is part of the sculpture and a life is gone. Say so
      // loudly — a silent refusal reads as a broken control.
      this.block?.flashCell(cell);
      this.hud.toast(
        `That cube is part of the sculpture${game.lives === 1 ? ' — last life' : ' — life lost'}.`,
      );
      this.updateStats();
      // The last life may just have been spent, so check for the lose state.
      this.maybeShowOverlay();
      return;
    }

    if (tool === 'chisel') {
      // The instance list changed, so rebuild the block and its numbers.
      this.block?.sync(game.board);
      this.numbers?.sync(game.board);
      this.pointer.resetHover();

      if (result.solved) {
        // Clean reveal: the sculpture, no annotations.
        this.numbers?.setVisible(false);
      } else if (result.autoPainted > 0) {
        this.hud.toast('Line complete — the cubes in it are marked as keeps.', 'good');
      }
    } else {
      this.block?.syncOne(game.board, cell);
      this.renderReadout();
    }

    this.updateStats();
    this.maybeShowOverlay();
  }

  private handleHover(cell: CellPos | null): void {
    this.hovered = cell;
    this.block?.setHover(cell);
    this.renderReadout();
  }

  // ------------------------------------------------------------------- hud

  private renderReadout(): void {
    const cell = this.hovered;
    if (!cell || !this.block) {
      this.hud.setHover(null);
      return;
    }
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
    this.pointer.dispose();
    if (this.block) {
      this.stage.scene.remove(this.block.mesh, this.block.hoverOutline);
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

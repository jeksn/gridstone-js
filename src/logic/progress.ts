/**
 * Solve history, so the start screen can show progress and reveal shape names.
 *
 * Plain data handling with the storage object injected, so it is testable in
 * Node and never throws in the browser when storage is unavailable (private
 * browsing, disabled cookies, quota full).
 */

export interface SolveRecord {
  /** Moves taken on the winning run. */
  moves: number;
  /** Epoch milliseconds of the solve. */
  at: number;
}

export interface ProgressData {
  solved: Record<string, SolveRecord>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PROGRESS_KEY = 'gridstone-carve.progress';

function browserStorage(): StorageLike | null {
  try {
    const storage = globalThis.localStorage;
    // Touch it: Safari private mode exposes localStorage but throws on write.
    const probe = '__gridstone_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

export class Progress {
  private data: ProgressData = { solved: {} };
  private readonly storage: StorageLike | null;
  private readonly key: string;

  constructor(storage: StorageLike | null = browserStorage(), key = PROGRESS_KEY) {
    this.storage = storage;
    this.key = key;
    this.load();
  }

  get available(): boolean {
    return this.storage !== null;
  }

  private load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        typeof (parsed as ProgressData).solved === 'object' &&
        (parsed as ProgressData).solved !== null
      ) {
        this.data = { solved: { ...(parsed as ProgressData).solved } };
      }
    } catch {
      // A corrupt record is not worth a crash; start fresh but keep playing.
      this.data = { solved: {} };
    }
  }

  private save(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.key, JSON.stringify(this.data));
    } catch {
      // Out of quota or blocked: progress is a nicety, never a blocker.
    }
  }

  isSolved(puzzleId: string): boolean {
    return Boolean(this.data.solved[puzzleId]);
  }

  recordOf(puzzleId: string): SolveRecord | null {
    return this.data.solved[puzzleId] ?? null;
  }

  /** Records a win, keeping the fewest-moves result. */
  recordSolve(puzzleId: string, moves: number, at = Date.now()): void {
    const existing = this.data.solved[puzzleId];
    if (existing && existing.moves <= moves) return;
    this.data.solved[puzzleId] = { moves, at };
    this.save();
  }

  get solvedCount(): number {
    return Object.keys(this.data.solved).length;
  }

  clear(): void {
    this.data = { solved: {} };
    this.save();
  }
}

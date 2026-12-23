type CoverTask = () => Promise<string | null>;
type CoverListener = (bookId: string, coverPath: string) => void;

/**
 * Runs cover jobs of the whole app one at a time: each of them holds a complete book file in
 * memory, so an import of many books must not start them all together. A book that is already
 * waiting is not processed twice, whoever asks for its cover.
 */
export class CoverTaskQueue {
  private static instance: CoverTaskQueue | null = null;

  private last: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, Promise<string | null>>();
  /** Books whose cover could not be made in this session. */
  private readonly withoutCover = new Set<string>();
  private listener: CoverListener | null = null;

  static getInstance(): CoverTaskQueue {
    if (!CoverTaskQueue.instance) {
      CoverTaskQueue.instance = new CoverTaskQueue();
    }
    return CoverTaskQueue.instance;
  }

  /** Called with every cover that was made. */
  setListener(listener: CoverListener | null): void {
    this.listener = listener;
  }

  /** False when the cover is already on its way or an earlier attempt has failed. */
  isWorthTrying(bookId: string): boolean {
    return !this.pending.has(bookId) && !this.withoutCover.has(bookId);
  }

  run(bookId: string, task: CoverTask): Promise<string | null> {
    const current = this.pending.get(bookId);
    if (current) {
      return current;
    }
    const job = this.last.then(() => this.execute(bookId, task));
    this.pending.set(bookId, job);
    this.last = job;
    return job;
  }

  private async execute(bookId: string, task: CoverTask): Promise<string | null> {
    let coverPath: string | null = null;
    try {
      coverPath = await task();
    } catch (err: unknown) {
      console.warn(`[CoverTaskQueue] No cover for book ${bookId}:`, err);
    }
    this.pending.delete(bookId);
    if (coverPath) {
      this.withoutCover.delete(bookId);
      this.listener?.(bookId, coverPath);
    } else {
      this.withoutCover.add(bookId);
    }
    return coverPath;
  }
}

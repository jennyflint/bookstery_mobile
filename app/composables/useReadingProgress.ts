import { useLibraryStore } from '../stores/libraryStore';
import { useBookSync } from './useBookSync';
import type { ReaderLocation, ReadingPosition } from '../types';

/** Scrolling reports a new position many times a second: write the latest one this often. */
const SAVE_DELAY_MS = 1_500;

let saved: ReadingPosition | null = null;
let pending: ReadingPosition | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> = Promise.resolve();

function toPosition(bookId: string, location: ReaderLocation): ReadingPosition {
  return { bookId, locator: location.locator, percentage: location.progressPercentage };
}

function isSame(a: ReadingPosition | null, b: ReadingPosition): boolean {
  return a?.bookId === b.bookId && a.locator === b.locator && a.percentage === b.percentage;
}

/**
 * Saves the reading position to the database and the sync queue. A position that did not change is
 * never written: its new time would make it win over a newer position from another device.
 */
export function useReadingProgress() {
  const libraryStore = useLibraryStore();
  const { queueProgress } = useBookSync();

  const write = async (position: ReadingPosition): Promise<void> => {
    try {
      const { bookId, locator, percentage } = position;
      await libraryStore.updateProgress(bookId, locator, percentage);
      await queueProgress(bookId, locator, percentage);
    } catch (err: unknown) {
      if (saved === position) saved = null;
      console.warn('[useReadingProgress] Failed to save the reading position:', err);
    }
  };

  /** Writes the latest position now. Call it before the reader or the app goes away. */
  const flushProgress = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const position = pending;
    pending = null;
    if (position) {
      saved = position;
      writing = writing.then(() => write(position));
    }
    return writing;
  };

  /** Remembers the position at which a book was opened, which needs no saving. */
  const startProgress = (bookId: string, location: ReaderLocation): void => {
    void flushProgress();
    saved = toPosition(bookId, location);
  };

  const trackProgress = (bookId: string, location: ReaderLocation): void => {
    // The engine has no position until the first page is shown.
    if (!location.locator) return;
    const position = toPosition(bookId, location);
    if (isSame(pending ?? saved, position)) return;
    pending = position;
    timer ??= setTimeout(() => void flushProgress(), SAVE_DELAY_MS);
  };

  return { startProgress, trackProgress, flushProgress };
}

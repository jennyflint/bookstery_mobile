import { computeCanonicalBookId } from './FileHashService';
import type { BookRecord } from '../../types';

const STORAGE_KEY = 'bookstery_removed_books';
const MAX_ENTRIES = 2_000;

function readIds(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

function writeIds(ids: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids.slice(-MAX_ENTRIES)));
  } catch {
    // Storage is full: at worst the book appears again after the next scan.
  }
}

/** Id that a scan gives to the file of the book, whatever way the book was added. */
async function scannedFileId(
  book: Pick<BookRecord, 'file_path' | 'file_size'>,
): Promise<string | null> {
  const name = book.file_path
    .replace(/^books\/[0-9a-f]{8,}_/i, '')
    .split('/')
    .pop();
  return name && book.file_size ? await computeCanonicalBookId(name, book.file_size) : null;
}

/**
 * Books that the user removed from the library while their files stay on the device: automatic
 * scans must not bring them back.
 */
export async function rememberRemovedBook(book: BookRecord): Promise<void> {
  const ids = new Set([book.id, await scannedFileId(book)]);
  const known = readIds().filter((id) => !ids.has(id));
  writeIds([...known, ...Array.from(ids).filter((id): id is string => id !== null)]);
}

/** Call when the user adds the book again. */
export async function forgetRemovedBook(book: BookRecord): Promise<void> {
  const known = readIds();
  if (known.length === 0) return;
  const fileId = await scannedFileId(book);
  const remaining = known.filter((id) => id !== book.id && id !== fileId);
  if (remaining.length !== known.length) writeIds(remaining);
}

export function getRemovedBookIds(): Set<string> {
  return new Set(readIds());
}

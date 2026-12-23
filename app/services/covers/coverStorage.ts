import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { toWebViewUrl } from '../NativeReaderBridge';
import type { BookRecord } from '../../types';

/** Address of covers in the web version; files at it are not reachable inside the Android app. */
const WEB_COVERS_PATH = '/covers/';

function cachedCoverKey(bookId: string): string {
  return `bookstery_cover_${bookId}`;
}

function coverFilePath(bookId: string): string {
  return `public/covers/${bookId}.webp`;
}

/** Stores a cover in the app files and returns the address that an <img> can show. */
export async function saveNativeCover(bookId: string, base64: string): Promise<string> {
  const { uri } = await Filesystem.writeFile({
    path: coverFilePath(bookId),
    data: base64,
    directory: Directory.Data,
    recursive: true,
  });
  // Older versions kept covers here as text, which soon fills the 5 MB limit of the storage.
  localStorage.removeItem(cachedCoverKey(bookId));
  return toWebViewUrl(uri);
}

export async function deleteStoredCover(bookId: string): Promise<void> {
  localStorage.removeItem(cachedCoverKey(bookId));
  if (!Capacitor.isNativePlatform()) return;

  // The second one is written by the native PDF thumbnail generator.
  const paths = [coverFilePath(bookId), `covers/${bookId.replace(/[^A-Za-z0-9_-]/g, '_')}.webp`];
  await Promise.allSettled(
    paths.map((path) => Filesystem.deleteFile({ path, directory: Directory.Data })),
  );
}

/** True for a cover saved by an older version under an address that the Android app cannot show. */
export function isUnreachableCover(book: BookRecord): boolean {
  return Capacitor.isNativePlatform() && Boolean(book.cover_path?.startsWith(WEB_COVERS_PATH));
}

/** Finds the cover that an older version saved; null when it has to be made again. */
export async function recoverCover(bookId: string): Promise<string | null> {
  const location = { path: coverFilePath(bookId), directory: Directory.Data };
  try {
    const { size } = await Filesystem.stat(location);
    if (size > 0) {
      const { uri } = await Filesystem.getUri(location);
      localStorage.removeItem(cachedCoverKey(bookId));
      return toWebViewUrl(uri);
    }
  } catch {
    // No such file: the cover may still be in the browser storage.
  }

  const base64 = localStorage.getItem(cachedCoverKey(bookId))?.split(',')[1];
  return base64 ? await saveNativeCover(bookId, base64) : null;
}

import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { computeCanonicalBookId } from '../scanner/FileHashService';
import type { BookRecord, ChatBookLibraryFormat } from '../../types';

/** Characters that file systems reject, and a limit that fits in 255 UTF-8 bytes. */
const UNSAFE_FILE_NAME = /[\\/:*?"<>|\p{Cc}]+/gu;
const MAX_NAME_LENGTH = 60;
const DOCUMENTS_FOLDER = 'Bookstery';

/** Size of the data that a Base64 string encodes. */
function base64Size(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length * 3) / 4 - padding;
}

function toSafeFileName(title: string): string {
  const name = Array.from(title.replace(UNSAFE_FILE_NAME, ' ').trim())
    .slice(0, MAX_NAME_LENGTH)
    .join('');
  return name || 'chat';
}

/** Stores a converted book in the app storage and returns its library record. */
export async function saveChatBookToLibrary(
  title: string,
  format: ChatBookLibraryFormat,
  author: string | null,
  base64: string,
): Promise<BookRecord> {
  const size = base64Size(base64);
  const fileName = `${toSafeFileName(title)}.${format}`;
  const id = await computeCanonicalBookId(fileName, size);
  const filePath = `books/${id}_${fileName}`;
  await Filesystem.writeFile({
    path: filePath,
    data: base64,
    directory: Directory.Data,
    recursive: true,
  });

  const now = Date.now();
  return {
    id,
    title,
    author,
    format,
    file_path: filePath,
    cover_path: null,
    locator: format === 'pdf' ? '1' : '',
    progress_percentage: 0,
    total_items: 0,
    last_read_at: now,
    updated_at: now,
    file_size: size,
    file_hash: id,
  };
}

/**
 * Stores an HTML chat, which the reader cannot open, in the user's documents.
 * Returns the URI to share it, or null on the web, where it is simply downloaded.
 */
export async function saveChatBookToDocuments(
  title: string,
  base64: string,
): Promise<string | null> {
  const name = toSafeFileName(title);
  if (!Capacitor.isNativePlatform()) {
    downloadHtml(`${name}.html`, base64);
    return null;
  }
  const { uri } = await Filesystem.writeFile({
    path: await findFreePath(name),
    data: base64,
    directory: Directory.Documents,
    recursive: true,
  });
  return uri;
}

export async function shareChatBookFile(title: string, uri: string): Promise<void> {
  const { Share } = await import('@capacitor/share');
  await Share.share({ title, url: uri, dialogTitle: title });
}

/** A path that does not overwrite an earlier chat of the same book. */
async function findFreePath(name: string): Promise<string> {
  for (let number = 1; ; number += 1) {
    const path = `${DOCUMENTS_FOLDER}/${name}${number > 1 ? ` (${number})` : ''}.html`;
    try {
      await Filesystem.stat({ path, directory: Directory.Documents });
    } catch {
      return path;
    }
  }
}

function downloadHtml(fileName: string, base64: string): void {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

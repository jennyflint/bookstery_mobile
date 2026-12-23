import JSZip from 'jszip';
import { loadBookBytesNative, readBookViaFilesystem } from '../BookFileLoader';
import type { BookRecord, ChatBookSourceFormat } from '../../types';

const MEGABYTE = 1024 * 1024;

const SOURCE_LIMITS: Record<ChatBookSourceFormat, { maxBytes: number; contentType: string }> = {
  epub: { maxBytes: 5 * MEGABYTE, contentType: 'application/epub+zip' },
  fb2: { maxBytes: 5 * MEGABYTE, contentType: 'application/octet-stream' },
  txt: { maxBytes: 2 * MEGABYTE, contentType: 'text/plain' },
};

/** A book file ready to be uploaded. */
export interface ChatBookUpload {
  fileName: string;
  contentType: string;
  base64: string;
}

export class ChatBookSourceError extends Error {
  constructor(readonly reason: 'unsupportedFormat' | 'fileTooLarge' | 'readFailed') {
    super(`Cannot convert the book to a chat: ${reason}`);
    this.name = 'ChatBookSourceError';
  }
}

/** Format to convert the book from, or null when the backend does not accept it. */
export function getChatBookSourceFormat(format: string | undefined): ChatBookSourceFormat | null {
  return format === 'epub' || format === 'fb2' || format === 'txt' ? format : null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Reads a library book and checks it against the limits of the backend. */
export async function prepareChatBookUpload(
  book: Pick<BookRecord, 'format' | 'file_path'>,
): Promise<ChatBookUpload> {
  const format = getChatBookSourceFormat(book.format);
  if (!format) {
    throw new ChatBookSourceError('unsupportedFormat');
  }

  let bytes: Uint8Array;
  try {
    bytes = await readBytes(book.file_path);
    if (format === 'fb2') {
      bytes = await unpackFb2(bytes);
    }
  } catch {
    throw new ChatBookSourceError('readFailed');
  }
  if (bytes.length === 0) {
    throw new ChatBookSourceError('readFailed');
  }

  const { maxBytes, contentType } = SOURCE_LIMITS[format];
  if (bytes.length > maxBytes) {
    throw new ChatBookSourceError('fileTooLarge');
  }
  // CapacitorHttp corrupts non-ASCII multipart file names, so the title is not sent.
  return { fileName: `book.${format}`, contentType, base64: bytesToBase64(bytes) };
}

async function readBytes(filePath: string): Promise<Uint8Array> {
  const data = (await loadBookBytesNative(filePath)) ?? (await readBookViaFilesystem(filePath));
  if (typeof data === 'string') {
    return new TextEncoder().encode(data);
  }
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/** The library also keeps `.fb2.zip` files as FB2; the backend accepts only plain ones. */
async function unpackFb2(bytes: Uint8Array): Promise<Uint8Array> {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) {
    return bytes;
  }
  const zip = await JSZip.loadAsync(bytes);
  const entry = Object.values(zip.files).find((file) => file.name.toLowerCase().endsWith('.fb2'));
  if (!entry) {
    throw new Error('No FB2 file in the archive');
  }
  return await entry.async('uint8array');
}

import { loadBookBytesNative, readBookViaFilesystem, resolveStoredBookUri } from '../BookFileLoader';
import {
  NativeReaderBridge,
  isNativeReaderBridgeAvailable,
  toWebViewUrl,
} from '../NativeReaderBridge';
import { SqliteService } from '../database/SqliteService';
import { CoverGenerationQueueService } from './CoverGenerationQueueService';
import type { BookRecord } from '../../types';

const THUMBNAIL_WIDTH = 360;

type CoverSource = Pick<BookRecord, 'id' | 'format' | 'file_path'>;

/** Draws the first page of a PDF natively: the file never gets into the memory of the WebView. */
async function createPdfThumbnail(
  book: CoverSource,
  sqliteService: SqliteService,
): Promise<string | null> {
  if (book.format !== 'pdf' || !isNativeReaderBridgeAvailable()) return null;
  try {
    const uri = await resolveStoredBookUri(book.file_path);
    if (!uri) return null;
    const thumbnail = await NativeReaderBridge.generatePdfThumbnail({
      uriOrPath: uri,
      bookId: book.id,
      maxWidth: THUMBNAIL_WIDTH,
    });
    const coverPath = toWebViewUrl(thumbnail.path);
    await sqliteService.updateCoverPath(book.id, coverPath);
    return coverPath;
  } catch {
    // Encrypted or malformed PDF: the JS extractor may still read it.
    return null;
  }
}

/**
 * Makes the cover of a stored book and saves it in the database. Holds the whole file in memory,
 * so call it through `CoverTaskQueue`. `bytes` is the content of the file when it is known.
 */
export async function createBookCover(
  book: CoverSource,
  bytes: Uint8Array | null = null,
  coverQueue: CoverGenerationQueueService = CoverGenerationQueueService.getInstance(),
  sqliteService: SqliteService = SqliteService.getInstance(),
): Promise<string | null> {
  const thumbnail = await createPdfThumbnail(book, sqliteService);
  if (thumbnail) return thumbnail;

  const data =
    bytes ??
    (await loadBookBytesNative(book.file_path)) ??
    (await readBookViaFilesystem(book.file_path));
  return await coverQueue.enqueue(book.id, book.format, data);
}

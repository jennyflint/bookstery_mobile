import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { mockShare } from '../../mocks/capacitor-plugins';
import { BookRepository } from '../../../app/services/database/BookRepository';
import { HighlightRepository } from '../../../app/services/database/HighlightRepository';
import { SqliteService } from '../../../app/services/database/SqliteService';
import {
  saveExportedFile,
  shareExportedFile,
  toExportFileName,
} from '../../../app/services/export/ExportFileService';
import { NotesExportService } from '../../../app/services/export/NotesExportService';
import { QuoteCardGeneratorService } from '../../../app/services/export/QuoteCardGeneratorService';
import type { BookRecord, ExportedDocumentPayload, QuoteCardOptions } from '../../../app/types';

const platform = vi.hoisted(() => ({ isNative: true }));
const saveToPublicFolder = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.isNative, getPlatform: () => 'android' },
  registerPlugin: () => ({}),
}));
vi.mock('../../../app/services/NativeReaderBridge', () => ({
  NativeReaderBridge: { saveToPublicFolder },
}));

const notes: ExportedDocumentPayload = {
  fileName: 'кобзар_notes.md',
  mimeType: 'text/markdown',
  content: '# Кобзар',
};
const share = { title: 'Кобзар', text: 'Notes' };
const card: QuoteCardOptions = {
  theme: 'sepia',
  quoteText: 'Реве та стогне Дніпр широкий',
  bookTitle: 'Кобзар',
};
const book: BookRecord = {
  id: 'book-1',
  title: 'Лісова пісня',
  author: 'Леся Українка',
  format: 'epub',
  file_path: 'books/lisova.epub',
  cover_path: null,
  locator: '',
  progress_percentage: 0,
  total_items: 0,
  last_read_at: 1,
  updated_at: 1,
};

describe('ExportFileService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    platform.isNative = true;
    saveToPublicFolder.mockReset().mockResolvedValue(undefined);
    mockShare.share.mockReset().mockResolvedValue({ activityType: 'app' });
    vi.mocked(Filesystem.writeFile).mockReset().mockResolvedValue({ uri: 'file:///cache/file' });
    vi.mocked(Filesystem.deleteFile).mockReset().mockResolvedValue(undefined);
  });

  it('keeps letters of any alphabet in file names', () => {
    expect(toExportFileName('Кобзар: вибране / 1840', 40)).toBe('кобзар_вибране_1840');
    expect(toExportFileName('Meditations', 40)).toBe('meditations');
    expect(toExportFileName('Довга назва', 5)).toBe('довга');
    expect(toExportFileName('???', 40)).toBe('book');
  });

  it('creates the folder and writes notes as text, not as Base64', async () => {
    await saveExportedFile(notes);

    expect(Filesystem.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        data: '# Кобзар',
        directory: Directory.Cache,
        recursive: true,
        encoding: Encoding.UTF8,
      }),
    );
  });

  it('moves a saved file to the public folder', async () => {
    await saveExportedFile(notes);

    expect(saveToPublicFolder).toHaveBeenCalledWith({
      path: 'file:///cache/file',
      fileName: 'кобзар_notes.md',
    });
    const written = vi.mocked(Filesystem.writeFile).mock.calls[0]![0].path;
    expect(Filesystem.deleteFile).toHaveBeenCalledWith({
      path: written,
      directory: Directory.Cache,
    });
  });

  it('reports a failed save and still removes the temporary file', async () => {
    saveToPublicFolder.mockRejectedValue(new Error('Storage permission denied'));

    await expect(saveExportedFile(notes)).rejects.toThrow('Storage permission denied');
    expect(Filesystem.deleteFile).toHaveBeenCalledTimes(1);
  });

  it('reports a file that could not be written', async () => {
    vi.mocked(Filesystem.writeFile).mockRejectedValue(new Error('Missing parent directory'));

    await expect(saveExportedFile(notes)).rejects.toThrow('Missing parent directory');
    await expect(shareExportedFile(notes, share)).rejects.toThrow('Missing parent directory');
    expect(mockShare.share).not.toHaveBeenCalled();
  });

  it('shares the written file and leaves it for the receiving app', async () => {
    await expect(shareExportedFile(notes, share)).resolves.toBe(true);

    expect(mockShare.share).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Кобзар', url: 'file:///cache/file' }),
    );
    expect(Filesystem.deleteFile).not.toHaveBeenCalled();
  });

  it('tells a closed share dialog from a failure', async () => {
    mockShare.share.mockRejectedValueOnce(new Error('Share canceled'));
    await expect(shareExportedFile(notes, share)).resolves.toBe(false);

    mockShare.share.mockRejectedValueOnce(new Error('No app found'));
    await expect(shareExportedFile(notes, share)).rejects.toThrow('No app found');
  });

  it('downloads the file in a browser', async () => {
    platform.isNative = false;
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await saveExportedFile({ ...notes, content: btoa('png'), isBase64: true });

    expect(click).toHaveBeenCalledTimes(1);
    expect(await (createUrl.mock.calls[0]![0] as File).text()).toBe('png');
    expect(Filesystem.writeFile).not.toHaveBeenCalled();
  });

  it('saves and shares a quote card as a PNG image', async () => {
    const service = QuoteCardGeneratorService.getInstance();
    vi.spyOn(service, 'generateDataUrl').mockResolvedValue('data:image/png;base64,QUJD');

    await service.saveToDevice(card);
    await expect(service.shareQuoteCard(card)).resolves.toBe(true);

    expect(saveToPublicFolder.mock.calls[0]![0].fileName).toMatch(/^quote_кобзар_\d+\.png$/);
    for (const [options] of vi.mocked(Filesystem.writeFile).mock.calls) {
      expect(options).toMatchObject({ data: 'QUJD', recursive: true });
      expect(options.encoding).toBeUndefined();
    }
  });

  it('saves the notes of a book under its title', async () => {
    const sqlite = SqliteService.getInstance();
    const books = new BookRepository(sqlite);
    vi.spyOn(books, 'getBookById').mockResolvedValue(book);
    const highlights = new HighlightRepository(sqlite);
    vi.spyOn(highlights, 'getHighlightsByBook').mockResolvedValue([]);

    await new NotesExportService(books, highlights).saveExportedNotes('book-1', 'md');

    expect(saveToPublicFolder.mock.calls[0]![0].fileName).toBe('лісова_пісня_notes.md');
    expect(vi.mocked(Filesystem.writeFile).mock.calls[0]![0].data).toContain('Лісова пісня');
  });
});

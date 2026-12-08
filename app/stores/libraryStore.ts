import { defineStore } from 'pinia';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { SqliteService } from '../services/database/SqliteService';
import { BookRepository } from '../services/database/BookRepository';
import { CoverGenerationQueueService } from '../services/covers/CoverGenerationQueueService';
import {
  NativeReaderBridge,
  isNativeReaderBridgeAvailable,
  toWebViewUrl,
} from '../services/NativeReaderBridge';
import { loadBookBytesNative, resolveStoredBookUri } from '../services/BookFileLoader';
import type { AddBookResult, BookFormat, BookRecord, RemoteProgressUpdate } from '../types';

function sortLibraryBooks(books: BookRecord[]): BookRecord[] {
  return [...books].sort((a, b) => {
    const pinA = a.is_pinned ?? 0;
    const pinB = b.is_pinned ?? 0;
    if (pinA !== pinB) {
      return pinB - pinA;
    }
    if (pinA === 1) {
      const timeA = a.pinned_at ?? 0;
      const timeB = b.pinned_at ?? 0;
      if (timeA !== timeB) {
        return timeB - timeA;
      }
    }
    return b.last_read_at - a.last_read_at;
  });
}

export const useLibraryStore = defineStore('library', {
  state: () => ({
    books: [] as BookRecord[],
    activeBook: null as BookRecord | null,
    isLoading: true,
    searchQuery: '',
    formatFilter: 'all' as 'all' | BookFormat,
  }),
  getters: {
    filteredBooks(state): BookRecord[] {
      const filtered = state.books.filter((book) => {
        const matchesQuery =
          !state.searchQuery ||
          book.title.toLowerCase().includes(state.searchQuery.toLowerCase()) ||
          (book.author && book.author.toLowerCase().includes(state.searchQuery.toLowerCase()));

        const matchesFormat = state.formatFilter === 'all' || book.format === state.formatFilter;

        return matchesQuery && matchesFormat;
      });
      return sortLibraryBooks(filtered);
    },
    totalBooksCount(state): number {
      return state.books.length;
    },
  },
  actions: {
    async loadBooks(): Promise<void> {
      this.isLoading = true;
      try {
        const sqlite = SqliteService.getInstance();
        this.books = await sqlite.getAllBooks();
        this.generateMissingCovers();
      } finally {
        this.isLoading = false;
      }
    },
    async generateMissingCovers(): Promise<void> {
      const missing = this.books.filter((b) => !b.cover_path);
      if (missing.length === 0) {
        return;
      }

      const queue = CoverGenerationQueueService.getInstance();

      for (const book of missing) {
        if (isNativeReaderBridgeAvailable() && (await this.generateNativeCover(book, queue))) {
          continue;
        }

        try {
          const fileData = await Filesystem.readFile({
            path: book.file_path,
            directory: Directory.Data,
          });

          if (fileData.data) {
            queue.enqueue(book.id, book.format, fileData.data).then((coverPath) => {
              if (coverPath) {
                this.updateCover(book.id, coverPath);
              }
            });
          }
        } catch {
          try {
            const docData = await Filesystem.readFile({
              path: book.file_path,
              directory: Directory.Documents,
            });
            if (docData.data) {
              queue.enqueue(book.id, book.format, docData.data).then((coverPath) => {
                if (coverPath) {
                  this.updateCover(book.id, coverPath);
                }
              });
            }
          } catch {}
        }
      }
    },
    /** Native cover pipeline: PdfRenderer thumbnails for PDFs, binary streaming for the JS extractor otherwise. */
    async generateNativeCover(
      book: BookRecord,
      queue: CoverGenerationQueueService,
    ): Promise<boolean> {
      try {
        if (book.format === 'pdf') {
          const uri = await resolveStoredBookUri(book.file_path);
          if (uri) {
            try {
              const thumbnail = await NativeReaderBridge.generatePdfThumbnail({
                uriOrPath: uri,
                bookId: book.id,
                maxWidth: 360,
              });
              await this.updateCover(book.id, toWebViewUrl(thumbnail.path));
              return true;
            } catch {
              // Encrypted or malformed PDF: let the JS extractor try below.
            }
          }
        }

        const bytes = await loadBookBytesNative(book.file_path);
        if (!bytes) {
          return false;
        }
        queue.enqueue(book.id, book.format, bytes).then((coverPath) => {
          if (coverPath) {
            this.updateCover(book.id, coverPath);
          }
        });
        return true;
      } catch {
        return false;
      }
    },
    findDuplicate(candidate: {
      id?: string;
      title?: string;
      author?: string | null;
      file_path?: string;
      file_size?: number | null;
    }): BookRecord | null {
      const candidateTitle = candidate.title?.trim().toLowerCase();
      const candidateAuthor = candidate.author?.trim().toLowerCase() || null;
      const candidateNormPath = candidate.file_path
        ? candidate.file_path.replace(/^file:\/\//, '')
        : undefined;
      const candidateFileName = candidateNormPath
        ? candidateNormPath.split('/').pop()?.toLowerCase()
        : undefined;
      const candidateSize =
        typeof candidate.file_size === 'number' && candidate.file_size > 0
          ? candidate.file_size
          : null;
      // Name / title matches are heuristics: two files with the same name but a different
      // size (e.g. "1.pdf" in two folders) are different books.
      const hasSizeConflict = (existing: BookRecord): boolean =>
        candidateSize !== null &&
        typeof existing.file_size === 'number' &&
        existing.file_size > 0 &&
        existing.file_size !== candidateSize;

      for (const existing of this.books) {
        if (candidate.id && existing.id === candidate.id) {
          return existing;
        }

        const existingNormPath = existing.file_path
          ? existing.file_path.replace(/^file:\/\//, '')
          : '';

        if (candidateNormPath && existingNormPath === candidateNormPath) {
          return existing;
        }

        if (candidate.file_path && existing.file_path === candidate.file_path) {
          return existing;
        }

        if (hasSizeConflict(existing)) {
          continue;
        }

        if (candidateFileName) {
          const existingFileName = existingNormPath.split('/').pop()?.toLowerCase();
          if (existingFileName && existingFileName === candidateFileName) {
            return existing;
          }
          const sandboxMatch = /^books\/[0-9a-f]{8,}_(.+)$/i.exec(existing.file_path);
          if (sandboxMatch && sandboxMatch[1].toLowerCase() === candidateFileName) {
            return existing;
          }
        }

        if (candidateTitle && existing.title.trim().toLowerCase() === candidateTitle) {
          const existingAuthor = existing.author?.trim().toLowerCase() || null;
          if (!candidateAuthor && !existingAuthor) {
            return existing;
          }
          if (candidateAuthor && existingAuthor && candidateAuthor === existingAuthor) {
            return existing;
          }
        }
      }
      return null;
    },
    isDuplicate(candidate: {
      id?: string;
      title?: string;
      author?: string | null;
      file_path?: string;
      file_size?: number | null;
    }): boolean {
      return this.findDuplicate(candidate) !== null;
    },
    async addBook(book: BookRecord): Promise<AddBookResult> {
      const duplicate = this.findDuplicate(book);
      if (duplicate) {
        return { success: false, isDuplicate: true, book: duplicate };
      }

      const sqlite = SqliteService.getInstance();
      await sqlite.upsertBook(book);
      const index = this.books.findIndex((b) => b.id === book.id);
      if (index !== -1) {
        this.books[index] = book;
      } else {
        this.books.unshift(book);
      }
      this.books = sortLibraryBooks(this.books);
      return { success: true, book };
    },
    async toggleBookPin(bookId: string): Promise<void> {
      const target = this.books.find((b) => b.id === bookId);
      if (!target) {
        return;
      }

      const previousPinned = target.is_pinned ?? 0;
      const previousPinnedAt = target.pinned_at ?? null;

      const newPinned = previousPinned === 1 ? 0 : 1;
      const newPinnedAt = newPinned === 1 ? Date.now() : null;

      target.is_pinned = newPinned;
      target.pinned_at = newPinnedAt;
      this.books = sortLibraryBooks(this.books);

      try {
        const repo = BookRepository.getInstance();
        await repo.togglePinBook(bookId);
      } catch (error) {
        target.is_pinned = previousPinned;
        target.pinned_at = previousPinnedAt;
        this.books = sortLibraryBooks(this.books);
        throw error;
      }
    },
    async removeBook(id: string): Promise<void> {
      const target = this.books.find((b) => b.id === id);
      if (target?.file_path && target.file_path.startsWith('books/')) {
        try {
          await Filesystem.deleteFile({
            path: target.file_path,
            directory: Directory.Data,
          });
        } catch {
          // File may already have been removed or moved
        }
      }
      const sqlite = SqliteService.getInstance();
      await sqlite.deleteBook(id);
      this.books = this.books.filter((b) => b.id !== id);
      if (this.activeBook?.id === id) {
        this.activeBook = null;
      }
    },
    async updateProgress(bookId: string, locator: string, percentage: number): Promise<void> {
      const sqlite = SqliteService.getInstance();
      await sqlite.updateReadingPosition(bookId, locator, percentage);
      const target = this.books.find((b) => b.id === bookId);
      if (target) {
        target.locator = locator;
        target.progress_percentage = percentage;
        target.last_read_at = Date.now();
        target.updated_at = Date.now();
      }
    },
    /** Mirrors a reading position that sync already stored in SQLite into the in-memory list. */
    applyRemoteProgress(update: RemoteProgressUpdate): void {
      const target = this.books.find((b) => b.id === update.bookId);
      if (!target) {
        return;
      }
      target.locator = update.locator;
      target.progress_percentage = update.progressPercentage;
      target.updated_at = update.updatedAt;
    },
    async updateCover(bookId: string, coverPath: string | null): Promise<void> {
      const sqlite = SqliteService.getInstance();
      await sqlite.updateCoverPath(bookId, coverPath);
      const target = this.books.find((b) => b.id === bookId);
      if (target) {
        target.cover_path = coverPath;
        target.updated_at = Date.now();
      }
    },
    setActiveBook(book: BookRecord | null): void {
      this.activeBook = book;
    },
    setSearchQuery(query: string): void {
      this.searchQuery = query;
    },
    setFormatFilter(format: 'all' | BookFormat): void {
      this.formatFilter = format;
    },
  },
});

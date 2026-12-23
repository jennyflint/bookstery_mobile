import { App } from '@capacitor/app';
import { defineStore } from 'pinia';
import { BackendApiError } from '../services/backend/BackendHttpClient';
import { ChatBookApiService } from '../services/backend/ChatBookApiService';
import {
  saveChatBookToDocuments,
  saveChatBookToLibrary,
} from '../services/backend/ChatBookFileService';
import {
  describeRequestError,
  describeServerFailure,
  isJobActive,
  isJobFollowed,
  isTransientError,
  loadJobs,
  saveJobs,
} from '../services/backend/chatBookJob';
import { getChatBookSourceFormat, prepareChatBookUpload } from '../services/backend/chatBookSource';
import { CoverGenerationQueueService } from '../services/covers/CoverGenerationQueueService';
import { CoverTaskQueue } from '../services/covers/CoverTaskQueue';
import { useLibraryStore } from './libraryStore';
import type { ChatBookJobFailure } from '../services/backend/chatBookJob';
import type {
  BookRecord,
  ChatBookConversionOptions,
  ChatBookJob,
  ChatBookLibraryFormat,
  ChatBookOutputFormat,
  ChatBookParserMode,
  ChatBookResponse,
} from '../types';

const POLL_INTERVAL_MS = 5_000;

let pollTimer: ReturnType<typeof setTimeout> | null = null;
/** Number of the latest availability check: a slow older one must not override it. */
let availabilityCheckId = 0;

/** Conversions of library books to chats: they run on the server and are followed from here. */
export const useChatBookStore = defineStore('chatBook', {
  state: () => ({
    jobs: [] as ChatBookJob[],
    /** Book the conversion dialog is open for. */
    dialogBook: null as BookRecord | null,
    /** Result of the check made when the app was last opened; false until it answers. */
    isBackendAvailable: false,
    isInitialized: false,
    isForeground: true,
    isPolling: false,
  }),
  getters: {
    /** The latest conversion of the book: earlier finished ones stay in the history. */
    jobForBook(state) {
      return (bookId: string): ChatBookJob | null =>
        state.jobs.filter((job) => job.sourceBookId === bookId).at(-1) ?? null;
    },
    activeCount(state): number {
      return state.jobs.filter(isJobActive).length;
    },
    /** True when the book can be converted now: its format is accepted and the backend answers. */
    canConvert(state) {
      return (format: string | undefined): boolean =>
        state.isBackendAvailable && getChatBookSourceFormat(format) !== null;
    },
  },
  actions: {
    /** Restores the jobs of the previous run and follows them while the app is on screen. */
    init(): void {
      if (this.isInitialized) {
        return;
      }
      this.isInitialized = true;
      this.jobs = loadJobs();
      void App.addListener('appStateChange', ({ isActive }) => {
        this.isForeground = isActive;
        if (isActive) {
          void this.checkBackend();
          void this.poll();
        } else {
          this.stopPolling();
        }
      });
      void this.checkBackend();
      void this.poll();
    },

    /** Conversion buttons are shown only while the backend answers. */
    async checkBackend(): Promise<void> {
      availabilityCheckId += 1;
      const checkId = availabilityCheckId;
      const isAvailable = await ChatBookApiService.getInstance().isAvailable();
      if (checkId === availabilityCheckId) {
        this.isBackendAvailable = isAvailable;
      }
    },

    openDialog(book: BookRecord): void {
      this.dialogBook = book;
    },

    closeDialog(): void {
      this.dialogBook = null;
    },

    async start(book: BookRecord, options: ChatBookConversionOptions): Promise<void> {
      const previous = this.jobForBook(book.id);
      if (previous && isJobActive(previous)) {
        return;
      }
      if (previous?.phase === 'failed') {
        this.cancel(previous.id);
      } else if (previous) {
        this.closeNotice(previous.id);
      }
      const job: ChatBookJob = {
        id: `${book.id}-${Date.now()}`,
        serverId: null,
        sourceBookId: book.id,
        sourceTitle: book.title,
        resultTitle: options.resultTitle,
        parserMode: options.parserMode,
        outputFormat: options.outputFormat,
        phase: 'uploading',
        stage: null,
        retryKind: null,
        errorKey: null,
        errorDetail: null,
        resultBookId: null,
        createdAt: Date.now(),
      };
      this.jobs.push(job);
      saveJobs(this.jobs);
      await this.upload(job.id, book);
    },

    async retry(
      jobId: string,
      parserMode?: ChatBookParserMode,
      newFormat?: ChatBookOutputFormat,
    ): Promise<void> {
      const job = this.findJob(jobId);
      if (!job || job.phase !== 'failed' || !job.retryKind) {
        return;
      }
      const { retryKind, serverId } = job;
      const outputFormat = newFormat ?? job.outputFormat;
      const mode = parserMode ?? job.parserMode;
      const cleared = {
        parserMode: mode,
        outputFormat,
        retryKind: null,
        errorKey: null,
        errorDetail: null,
        isNoticeClosed: false,
      };

      if (retryKind === 'upload' || !serverId) {
        this.updateJob(jobId, { ...cleared, serverId: null, stage: null, phase: 'uploading' });
        const book = await this.findSourceBook(job.sourceBookId);
        if (!book) {
          this.failJob(jobId, { errorKey: 'sourceMissing', retryKind: null, errorDetail: null });
          return;
        }
        await this.upload(jobId, book);
        return;
      }

      this.updateJob(jobId, { ...cleared, phase: 'processing' });
      if (retryKind === 'server') {
        try {
          const api = ChatBookApiService.getInstance();
          this.applyStatus(jobId, await api.retry(serverId, mode, outputFormat));
        } catch (err: unknown) {
          // 409: the server is already working on it, so only follow it.
          if (!(err instanceof BackendApiError && err.status === 409)) {
            this.failJob(jobId, describeRequestError(err, 'server'));
            return;
          }
        }
      }
      await this.poll();
    },

    /** Hides a finished job everywhere but on the conversions page. */
    closeNotice(jobId: string): void {
      this.updateJob(jobId, { isNoticeClosed: true });
    },

    /** Forgets a job, in any phase, and removes its book from the server. */
    cancel(jobId: string): void {
      const job = this.findJob(jobId);
      this.jobs = this.jobs.filter((item) => item.id !== jobId);
      saveJobs(this.jobs);
      if (job?.serverId && job.phase !== 'done') {
        void this.removeFromServer(job.serverId);
      }
    },

    async upload(jobId: string, book: BookRecord): Promise<void> {
      const api = ChatBookApiService.getInstance();
      try {
        const file = await prepareChatBookUpload(book);
        if (!(await api.isAvailable())) {
          this.failJob(jobId, {
            errorKey: 'backendUnavailable',
            retryKind: 'upload',
            errorDetail: null,
          });
          return;
        }
        const job = this.findJob(jobId);
        if (!job) {
          return;
        }
        const status = await api.create(file, job.parserMode);
        if (!this.findJob(jobId)) {
          // Cancelled while the file was on its way.
          await this.removeFromServer(status.id);
          return;
        }
        this.updateJob(jobId, { serverId: status.id, phase: 'processing' });
        this.applyStatus(jobId, status);
      } catch (err: unknown) {
        this.failJob(jobId, describeRequestError(err, 'upload'));
        return;
      }
      this.schedulePoll();
    },

    /** Asks the server about every followed job, then plans the next round. */
    async poll(): Promise<void> {
      if (this.isPolling) {
        return;
      }
      this.stopPolling();
      this.isPolling = true;
      try {
        for (const { id } of this.jobs.filter(isJobFollowed)) {
          if (!this.isForeground) {
            break;
          }
          await this.pollJob(id);
        }
      } finally {
        this.isPolling = false;
        this.schedulePoll();
      }
    },

    async pollJob(jobId: string): Promise<void> {
      const job = this.findJob(jobId);
      if (!job?.serverId || !isJobFollowed(job)) {
        return;
      }
      try {
        const status = await ChatBookApiService.getInstance().getStatus(
          job.serverId,
          job.outputFormat,
        );
        this.applyStatus(jobId, status);
        if (status.stage === 'ready' && status.download_url) {
          await this.saveResult(jobId, status.download_url);
        }
      } catch (err: unknown) {
        if (!isTransientError(err)) {
          this.failJob(jobId, describeRequestError(err, 'resume'));
        }
      }
    },

    async saveResult(jobId: string, downloadUrl: string): Promise<void> {
      const api = ChatBookApiService.getInstance();
      this.updateJob(jobId, { phase: 'downloading' });

      let base64: string;
      try {
        base64 = await api.download(downloadUrl);
      } catch (err: unknown) {
        if (err instanceof BackendApiError && err.status !== 400) {
          throw err;
        }
        this.failJob(jobId, { errorKey: 'downloadFailed', retryKind: 'resume', errorDetail: null });
        return;
      }

      const job = this.findJob(jobId);
      if (!job) {
        return;
      }
      let result: Pick<ChatBookJob, 'resultBookId' | 'resultFileUri'>;
      try {
        result =
          job.outputFormat === 'html'
            ? {
                resultBookId: null,
                resultFileUri: await saveChatBookToDocuments(job.resultTitle, base64),
              }
            : {
                resultBookId: await this.addToLibrary(job, job.outputFormat, base64),
                resultFileUri: null,
              };
      } catch (err: unknown) {
        console.error('[chatBookStore] Could not save the converted book:', err);
        this.failJob(jobId, { errorKey: 'saveFailed', retryKind: 'resume', errorDetail: null });
        return;
      }

      this.updateJob(jobId, { phase: 'done', ...result });
      if (job.serverId) {
        void this.removeFromServer(job.serverId);
      }
    },

    /** Saves the converted book to the library and returns its id. */
    async addToLibrary(
      job: ChatBookJob,
      format: ChatBookLibraryFormat,
      base64: string,
    ): Promise<string> {
      const source = await this.findSourceBook(job.sourceBookId);
      const author = source?.author ?? null;
      const record = await saveChatBookToLibrary(job.resultTitle, format, author, base64);
      const added = await useLibraryStore().addBook(record);
      if (added.success) {
        void this.generateCover(record, base64);
      }
      // A duplicate is this very file, saved before the app was closed.
      return added.book?.id ?? record.id;
    },

    async generateCover(book: BookRecord, base64: string): Promise<void> {
      try {
        const coverPath = await CoverTaskQueue.getInstance().run(book.id, () => {
          const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
          return CoverGenerationQueueService.getInstance().enqueue(book.id, book.format, bytes);
        });
        if (coverPath) {
          useLibraryStore().showCover(book.id, coverPath);
        }
      } catch (err: unknown) {
        console.warn('[chatBookStore] Cover extraction failed:', err);
      }
    },

    /** Best effort: the server also removes old books by itself. */
    async removeFromServer(serverId: string): Promise<void> {
      try {
        await ChatBookApiService.getInstance().remove(serverId);
      } catch (err: unknown) {
        console.warn('[chatBookStore] Could not remove the book from the server:', err);
      }
    },

    applyStatus(jobId: string, status: ChatBookResponse): void {
      this.updateJob(jobId, { stage: status.stage });
      if (status.stage === 'failed') {
        this.failJob(jobId, describeServerFailure(status));
      }
    },

    async findSourceBook(bookId: string): Promise<BookRecord | null> {
      const libraryStore = useLibraryStore();
      const find = () => libraryStore.books.find((book) => book.id === bookId) ?? null;
      const loaded = find();
      if (loaded) {
        return loaded;
      }
      await libraryStore.loadBooks();
      return find();
    },

    findJob(jobId: string): ChatBookJob | null {
      return this.jobs.find((job) => job.id === jobId) ?? null;
    },

    updateJob(jobId: string, changes: Partial<ChatBookJob>): void {
      const job = this.findJob(jobId);
      if (job) {
        Object.assign(job, changes);
        saveJobs(this.jobs);
      }
    },

    failJob(jobId: string, reason: ChatBookJobFailure): void {
      this.updateJob(jobId, { phase: 'failed', ...reason });
    },

    schedulePoll(): void {
      if (this.isForeground && !this.isPolling && this.jobs.some(isJobFollowed)) {
        this.stopPolling();
        pollTimer = setTimeout(() => void this.poll(), POLL_INTERVAL_MS);
      }
    },

    stopPolling(): void {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    },
  },
});

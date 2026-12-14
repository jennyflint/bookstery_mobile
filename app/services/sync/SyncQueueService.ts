import { Network, type ConnectionStatus } from '@capacitor/network';
import { App, type AppState } from '@capacitor/app';
import { SqliteService } from '../database/SqliteService';
import { GoogleAuthService } from '../auth/GoogleAuthService';
import { GoogleDriveFolderService } from '../drive/GoogleDriveFolderService';
import { SyncConflictResolver } from './SyncConflictResolver';
import type {
  SyncQueueItem,
  BookProgressRecord,
  RemoteProgressUpdate,
  SyncRunResult,
} from '../../types';

type RemoteProgressListener = (update: RemoteProgressUpdate) => void;
type OnlineChangeListener = (isOnline: boolean) => void;

export class SyncQueueService {
  private static instance: SyncQueueService | null = null;
  private sqliteService: SqliteService;
  private authService: GoogleAuthService;
  private folderService: GoogleDriveFolderService;
  private isOnline: boolean = true;
  private isProcessing: boolean = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private networkListenerHandle: { remove: () => void } | null = null;
  private appStateListenerHandle: { remove: () => void } | null = null;
  private isInitialized: boolean = false;
  private currentRun: Promise<SyncRunResult> | null = null;
  private remoteProgressListeners = new Set<RemoteProgressListener>();
  private onlineChangeListeners = new Set<OnlineChangeListener>();
  private lastFailureReason: string | null = null;

  constructor(
    sqliteService?: SqliteService,
    authService?: GoogleAuthService,
    folderService?: GoogleDriveFolderService,
  ) {
    this.sqliteService = sqliteService || SqliteService.getInstance();
    this.authService = authService || GoogleAuthService.getInstance();
    this.folderService = folderService || GoogleDriveFolderService.getInstance();
  }

  static getInstance(): SyncQueueService {
    if (!SyncQueueService.instance) {
      SyncQueueService.instance = new SyncQueueService();
    }
    return SyncQueueService.instance;
  }

  async init(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    try {
      const status = await Network.getStatus();
      this.isOnline = status.connected;
    } catch {
      this.isOnline = true;
    }

    try {
      this.networkListenerHandle = await Network.addListener(
        'networkStatusChange',
        async (status: ConnectionStatus) => {
          const wasOffline = !this.isOnline;
          this.isOnline = status.connected;
          for (const listener of this.onlineChangeListeners) {
            listener(this.isOnline);
          }
          if (wasOffline && this.isOnline && this.authService.isAuthenticated()) {
            await this.processQueue();
          }
        },
      );
    } catch {
    }

    try {
      this.appStateListenerHandle = await App.addListener(
        'appStateChange',
        async (state: AppState) => {
          if (!state.isActive && this.authService.isAuthenticated()) {
            this.cancelDebounce();
            await this.processQueue();
          } else if (state.isActive && this.authService.isAuthenticated()) {
            await this.processQueue();
          }
        },
      );
    } catch {
    }

    this.isInitialized = true;
  }

  async enqueue(
    bookId: string,
    locator: string,
    progressPercentage: number,
  ): Promise<void> {
    const now = Date.now();
    await this.sqliteService.updateReadingPosition(bookId, locator, progressPercentage);
    await this.sqliteService.enqueueSyncItem({
      book_id: bookId,
      locator,
      progress_percentage: progressPercentage,
      updated_at: now,
      status: 'pending',
    });
  }

  async queueWithDebounce(
    bookId: string,
    locator: string,
    progressPercentage: number,
    delayMs = 4000,
  ): Promise<void> {
    await this.enqueue(bookId, locator, progressPercentage);

    if (!this.authService.isAuthenticated()) {
      return;
    }

    this.cancelDebounce();

    this.debounceTimer = setTimeout(async () => {
      this.debounceTimer = null;
      await this.processQueue();
    }, delayMs);
  }

  cancelDebounce(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  async peekPending(): Promise<SyncQueueItem[]> {
    return await this.sqliteService.getPendingSyncQueue();
  }

  async markSynced(id: number): Promise<void> {
    await this.sqliteService.updateSyncQueueStatus(id, 'synced');
  }

  async markFailed(id: number): Promise<void> {
    await this.sqliteService.updateSyncQueueStatus(id, 'failed');
  }

  /**
   * Subscribes to remote positions written into SQLite by sync, so in-memory stores
   * (library list, open reader) can be refreshed. Returns an unsubscribe function.
   */
  onRemoteProgressApplied(listener: RemoteProgressListener): () => void {
    this.remoteProgressListeners.add(listener);
    return () => {
      this.remoteProgressListeners.delete(listener);
    };
  }

  /** Subscribes to connectivity changes. Returns an unsubscribe function. */
  onOnlineChange(listener: OnlineChangeListener): () => void {
    this.onlineChangeListeners.add(listener);
    return () => {
      this.onlineChangeListeners.delete(listener);
    };
  }

  private notifyRemoteProgressApplied(update: RemoteProgressUpdate): void {
    for (const listener of this.remoteProgressListeners) {
      try {
        listener(update);
      } catch (err) {
        console.warn('[SyncQueueService] Remote progress listener failed:', err);
      }
    }
  }

  async processQueue(options?: { immediate?: boolean }): Promise<SyncRunResult> {
    if (options?.immediate) {
      this.cancelDebounce();
    }

    if (this.currentRun) {
      if (!options?.immediate) {
        return this.currentRun;
      }
      // An explicit sync must include items queued after the running pass read the queue.
      await this.currentRun.catch(() => 'failed' as const);
    }

    if (!this.authService.isAuthenticated()) {
      return 'skipped';
    }

    if (!this.isOnline) {
      return 'skipped';
    }

    const run = this.runQueue();
    this.currentRun = run;
    this.isProcessing = true;
    try {
      return await run;
    } finally {
      if (this.currentRun === run) {
        this.currentRun = null;
        this.isProcessing = false;
      }
    }
  }

  private recordFailure(err: unknown): void {
    this.lastFailureReason = err instanceof Error ? err.message : String(err);
  }

  private async runQueue(): Promise<SyncRunResult> {
    this.lastFailureReason = null;
    let accessToken: string;
    try {
      accessToken = await this.authService.getAccessToken();
    } catch (err) {
      console.warn('[SyncQueueService] Failed to obtain access token:', err);
      this.recordFailure(err);
      return 'failed';
    }

    let folderId: string;
    try {
      folderId = await this.folderService.ensureStorageFolder(accessToken);
    } catch (err) {
      console.warn('[SyncQueueService] Failed to resolve Drive storage folder:', err);
      this.recordFailure(err);
      return 'failed';
    }

    let hasFailures = false;

    await this.sqliteService.requeueUnsyncedItems();
    const pendingItems = await this.peekPending();
    if (pendingItems.length > 0) {
      for (const item of pendingItems) {
        if (!item.id) {
          continue;
        }

        await this.sqliteService.updateSyncQueueStatus(item.id, 'processing');

        try {
          const remote = await this.folderService.fetchBookProgress(
            folderId,
            item.book_id,
            accessToken,
          );

          const localBook = await this.sqliteService.getBookById(item.book_id);

          if (remote) {
            const conflictResult = SyncConflictResolver.resolve(
              {
                locator: item.locator,
                progress_percentage: item.progress_percentage,
                updated_at: item.updated_at,
              },
              {
                locator: remote.locator,
                progress_percentage: remote.progressPercentage,
                updated_at: remote.updatedAt,
              },
            );

            if (conflictResult.source === 'local') {
              const payload: BookProgressRecord = {
                bookId: item.book_id,
                locator: item.locator,
                progressPercentage: item.progress_percentage,
                updatedAt: item.updated_at,
                title: localBook?.title,
                fileSize: localBook?.file_size,
              };
              await this.folderService.uploadBookProgress(
                folderId,
                item.book_id,
                payload,
                accessToken,
              );
            } else {
              await this.sqliteService.updateReadingPosition(
                item.book_id,
                conflictResult.winnerLocator,
                conflictResult.winnerPercentage,
                conflictResult.winnerUpdatedAt,
              );
              this.notifyRemoteProgressApplied({
                bookId: item.book_id,
                locator: conflictResult.winnerLocator,
                progressPercentage: conflictResult.winnerPercentage,
                updatedAt: conflictResult.winnerUpdatedAt,
              });
            }
          } else {
            const payload: BookProgressRecord = {
              bookId: item.book_id,
              locator: item.locator,
              progressPercentage: item.progress_percentage,
              updatedAt: item.updated_at,
              title: localBook?.title,
              fileSize: localBook?.file_size,
            };
            await this.folderService.uploadBookProgress(
              folderId,
              item.book_id,
              payload,
              accessToken,
            );
          }

          await this.markSynced(item.id);

          await new Promise((resolve) => setTimeout(resolve, 100));
        } catch (err) {
          console.warn('[SyncQueueService] Failed to sync item:', item.book_id, err);
          hasFailures = true;
          this.recordFailure(err);
          await this.markFailed(item.id);
        }
      }

      await this.sqliteService.clearSyncedQueue();
    }

    await this.pullRemoteProgress(folderId, accessToken);

    const session = await this.sqliteService.getUserSession();
    if (session) {
      await this.sqliteService.saveUserSession({
        email: session.email,
        display_name: session.display_name,
        last_sync_at: Date.now(),
        drive_folder_id: folderId,
      });
    }

    if (hasFailures) {
      // The stored folder may be deleted or belong to another account: look it up again next run.
      this.folderService.clearFolderCache();
      return 'failed';
    }
    return 'synced';
  }

  async pullRemoteProgress(folderId: string, accessToken: string): Promise<number> {
    try {
      const manifest = await this.folderService.fetchManifest(folderId, accessToken);
      if (!manifest) {
        return 0;
      }

      const localBooks = await this.sqliteService.getAllBooks();
      const pendingItems = await this.peekPending();
      let updatedCount = 0;

      for (const book of localBooks) {
        let remoteBookId: string | null = null;
        let manifestEntry = manifest[book.id];

        if (manifestEntry) {
          remoteBookId = book.id;
        } else {
          const normalizedBookTitle = book.title?.trim().toLowerCase();
          for (const [candidateId, entry] of Object.entries(manifest)) {
            const normalizedEntryTitle = entry.title?.trim().toLowerCase();
            const sizesMatch =
              Boolean(entry.fileSize && book.file_size && entry.fileSize === book.file_size);
            const titlesMatch =
              Boolean(normalizedEntryTitle && normalizedBookTitle && normalizedEntryTitle === normalizedBookTitle);
            if (sizesMatch && titlesMatch) {
              manifestEntry = entry;
              remoteBookId = candidateId;
              break;
            }
          }
        }

        if (!manifestEntry || !remoteBookId) {
          continue;
        }

        const pendingForBook = pendingItems.find((p) => p.book_id === book.id);
        if (pendingForBook && pendingForBook.updated_at >= manifestEntry.updatedAt) {
          continue;
        }

        const isNewer = manifestEntry.updatedAt > book.updated_at;
        const isInitialCatchUp =
          book.progress_percentage === 0 && manifestEntry.progressPercentage > book.progress_percentage;

        if (isNewer || isInitialCatchUp) {
          const remote = await this.folderService.fetchBookProgress(
            folderId,
            remoteBookId,
            accessToken,
          );
          if (remote && remote.locator) {
            await this.sqliteService.updateReadingPosition(
              book.id,
              remote.locator,
              remote.progressPercentage,
              remote.updatedAt,
            );
            book.locator = remote.locator;
            book.progress_percentage = remote.progressPercentage;
            book.updated_at = remote.updatedAt;
            updatedCount++;
            this.notifyRemoteProgressApplied({
              bookId: book.id,
              locator: remote.locator,
              progressPercentage: remote.progressPercentage,
              updatedAt: remote.updatedAt,
            });
          }
        }
      }

      return updatedCount;
    } catch (err) {
      console.warn('[SyncQueueService] pullRemoteProgress error:', err);
      return 0;
    }
  }

  async pullSingleBookProgress(
    bookId: string,
  ): Promise<{ locator: string; progressPercentage: number; updatedAt: number } | null> {
    if (!this.authService.isAuthenticated() || !this.isOnline) {
      return null;
    }

    try {
      let accessToken: string;
      try {
        accessToken = await this.authService.getAccessToken();
      } catch {
        return null;
      }

      let folderId: string;
      try {
        folderId = await this.folderService.ensureStorageFolder(accessToken);
      } catch {
        return null;
      }

      const book = await this.sqliteService.getBookById(bookId);
      const manifest = await this.folderService.fetchManifest(folderId, accessToken);
      let remoteBookId: string = bookId;
      let manifestEntry = manifest ? manifest[bookId] : null;

      if (!manifestEntry && manifest && book) {
        const normalizedBookTitle = book.title?.trim().toLowerCase();
        for (const [candidateId, entry] of Object.entries(manifest)) {
          const normalizedEntryTitle = entry.title?.trim().toLowerCase();
          const sizesMatch =
            Boolean(entry.fileSize && book.file_size && entry.fileSize === book.file_size);
          const titlesMatch =
            Boolean(normalizedEntryTitle && normalizedBookTitle && normalizedEntryTitle === normalizedBookTitle);
          if (sizesMatch && titlesMatch) {
            manifestEntry = entry;
            remoteBookId = candidateId;
            break;
          }
        }
      }

      const pendingItems = await this.peekPending();
      const pendingForBook = pendingItems.find((p) => p.book_id === bookId);
      if (pendingForBook && manifestEntry && pendingForBook.updated_at >= manifestEntry.updatedAt) {
        return null;
      }

      const remote = await this.folderService.fetchBookProgress(folderId, remoteBookId, accessToken);
      if (!remote || !remote.locator) {
        return null;
      }

      if (pendingForBook && pendingForBook.updated_at >= remote.updatedAt) {
        return null;
      }

      const localUpdatedAt = book?.updated_at ?? 0;
      const localProgress = book?.progress_percentage ?? 0;
      const isNewer = remote.updatedAt > localUpdatedAt;
      const isInitialCatchUp = localProgress === 0 && remote.progressPercentage > localProgress;

      if (isNewer || isInitialCatchUp) {
        await this.sqliteService.updateReadingPosition(
          bookId,
          remote.locator,
          remote.progressPercentage,
          remote.updatedAt,
        );
        this.notifyRemoteProgressApplied({
          bookId,
          locator: remote.locator,
          progressPercentage: remote.progressPercentage,
          updatedAt: remote.updatedAt,
        });
      }

      return {
        locator: remote.locator,
        progressPercentage: remote.progressPercentage,
        updatedAt: remote.updatedAt,
      };
    } catch (err) {
      console.warn('[SyncQueueService] pullSingleBookProgress failed:', err);
      return null;
    }
  }

  /** Runs a sync pass immediately; rejects when the pass could not sync everything. */
  async flushPending(): Promise<void> {
    const result = await this.processQueue({ immediate: true });
    if (result === 'failed') {
      throw new Error(
        this.lastFailureReason ? `Sync failed: ${this.lastFailureReason}` : 'Sync failed',
      );
    }
  }

  getIsOnline(): boolean {
    return this.isOnline;
  }

  getIsProcessing(): boolean {
    return this.isProcessing;
  }

  destroy(): void {
    this.cancelDebounce();
    if (this.networkListenerHandle) {
      this.networkListenerHandle.remove();
      this.networkListenerHandle = null;
    }
    if (this.appStateListenerHandle) {
      this.appStateListenerHandle.remove();
      this.appStateListenerHandle = null;
    }
    this.isInitialized = false;
  }
}

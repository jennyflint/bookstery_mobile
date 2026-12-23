import { Capacitor } from '@capacitor/core';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendApiError } from '../../../app/services/backend/BackendHttpClient';
import { ChatBookApiService } from '../../../app/services/backend/ChatBookApiService';
import { CoverGenerationQueueService } from '../../../app/services/covers/CoverGenerationQueueService';
import { useChatBookStore } from '../../../app/stores/chatBookStore';
import { useLibraryStore } from '../../../app/stores/libraryStore';
import type { BookRecord, ChatBookResponse } from '../../../app/types';
import { mockApp, mockFilesystem } from '../../mocks/capacitor-plugins';

const book: BookRecord = {
  id: 'source',
  title: 'Кобзар',
  author: 'Шевченко',
  format: 'epub',
  file_path: 'books/source.epub',
  cover_path: null,
  locator: '',
  progress_percentage: 0,
  total_items: 0,
  last_read_at: 1,
  updated_at: 1,
};
const options = { parserMode: 'llm', outputFormat: 'epub', resultTitle: 'Кобзар (чат)' } as const;

const status = (changes: Partial<ChatBookResponse> = {}): ChatBookResponse => ({
  id: 'server-1',
  name: 'book.epub',
  parser_mode: 'llm',
  llm_provider: null,
  stage: 'parsing',
  failed_step: null,
  error_code: null,
  error_message: null,
  can_retry: false,
  export_id: null,
  download_url: null,
  created_at: '',
  updated_at: '',
  ...changes,
});
const ready = status({ stage: 'ready', download_url: '/api/v1/book/download/server-1/item/1' });

describe('chatBookStore', () => {
  const api = ChatBookApiService.getInstance();

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    setActivePinia(createPinia());
    vi.clearAllMocks();
    mockFilesystem.readFile.mockResolvedValue({ data: btoa('epub bytes') });
    mockFilesystem.writeFile.mockResolvedValue({ uri: 'file:///mock/path' });
    useLibraryStore().books = [{ ...book }];
    vi.spyOn(CoverGenerationQueueService.getInstance(), 'enqueue').mockResolvedValue(null);
    vi.spyOn(api, 'isAvailable').mockResolvedValue(true);
    vi.spyOn(api, 'create').mockResolvedValue(status({ stage: 'preparing' }));
    vi.spyOn(api, 'getStatus').mockResolvedValue(status());
    vi.spyOn(api, 'retry').mockResolvedValue(status());
    vi.spyOn(api, 'download').mockResolvedValue(btoa('chat epub'));
    vi.spyOn(api, 'remove').mockResolvedValue();
  });

  afterEach(() => {
    useChatBookStore().stopPolling();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('uploads, polls, saves the chat to the library and cleans up the server', async () => {
    const store = useChatBookStore();
    await store.start(book, options);
    expect(api.create).toHaveBeenCalledWith(expect.anything(), 'llm');
    expect(api.getStatus).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5000);
    expect(store.jobs[0]).toMatchObject({ phase: 'processing', stage: 'parsing' });

    vi.mocked(api.getStatus).mockResolvedValue(ready);
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(store.jobs[0].phase).toBe('done'));

    const chat = useLibraryStore().books.find((b) => b.id === store.jobs[0].resultBookId);
    expect(chat).toMatchObject({ title: 'Кобзар (чат)', author: 'Шевченко', file_size: 9 });
    expect(api.remove).toHaveBeenCalledWith('server-1');
  });

  it('adds a PDF chat to the library', async () => {
    vi.mocked(api.getStatus).mockResolvedValue(ready);
    const store = useChatBookStore();
    await store.start(book, { ...options, outputFormat: 'pdf' });
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(store.jobs[0].phase).toBe('done'));

    expect(api.getStatus).toHaveBeenCalledWith('server-1', 'pdf');
    const chat = useLibraryStore().books.find((b) => b.id === store.jobs[0].resultBookId);
    expect(chat).toMatchObject({ format: 'pdf', locator: '1' });
  });

  it('saves an HTML chat to the documents without overwriting, not to the library', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    mockFilesystem.stat.mockResolvedValueOnce({ size: 1, mtime: 1 });
    mockFilesystem.stat.mockRejectedValueOnce(new Error('no file'));
    vi.mocked(api.getStatus).mockResolvedValue(ready);
    const store = useChatBookStore();
    await store.start(book, { ...options, outputFormat: 'html' });
    await vi.advanceTimersByTimeAsync(5000);

    expect(mockFilesystem.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'Bookstery/Кобзар (чат) (2).html',
        directory: 'DOCUMENTS',
      }),
    );
    expect(store.jobs[0]).toMatchObject({
      phase: 'done',
      resultBookId: null,
      resultFileUri: 'file:///mock/path',
    });
    expect(useLibraryStore().books).toHaveLength(1);
  });

  it('keeps following the server through network errors', async () => {
    const store = useChatBookStore();
    await store.start(book, options);
    vi.mocked(api.getStatus).mockRejectedValueOnce(new BackendApiError(0, null));
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.jobs[0].phase).toBe('processing');
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.getStatus).toHaveBeenCalledTimes(2);
  });

  it('does not poll in the background and polls at once on return', async () => {
    const store = useChatBookStore();
    store.init();
    const onChange = mockApp.addListener.mock.calls.at(-1)?.[1] as (s: {
      isActive: boolean;
    }) => void;
    await store.start(book, options);

    onChange({ isActive: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.getStatus).not.toHaveBeenCalled();

    onChange({ isActive: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.getStatus).toHaveBeenCalledTimes(1);
  });

  it('checks the backend on launch and on every return to the app', async () => {
    const store = useChatBookStore();
    expect(store.canConvert('epub')).toBe(false);
    store.init();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.canConvert('epub')).toBe(true);
    expect(store.canConvert('pdf')).toBe(false);

    const onChange = mockApp.addListener.mock.calls.at(-1)?.[1] as (s: {
      isActive: boolean;
    }) => void;
    vi.mocked(api.isAvailable).mockResolvedValue(false);
    onChange({ isActive: false });
    onChange({ isActive: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.isAvailable).toHaveBeenCalledTimes(2);
    expect(store.canConvert('epub')).toBe(false);
  });

  it('retries a failed parsing with another model', async () => {
    const store = useChatBookStore();
    await store.start(book, options);
    vi.mocked(api.getStatus).mockResolvedValueOnce(
      status({ stage: 'failed', error_code: 'PARSING_FAILED', can_retry: true }),
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.jobs[0]).toMatchObject({ errorKey: 'parsingFailed', retryKind: 'server' });

    await store.retry(store.jobs[0].id, 'spacy_llm');
    expect(api.retry).toHaveBeenCalledWith('server-1', 'spacy_llm', 'epub');
    expect(store.jobs[0]).toMatchObject({ phase: 'processing', errorKey: null });
  });

  it('shows the limit message of the server', async () => {
    vi.mocked(api.create).mockRejectedValue(new BackendApiError(429, { detail: 'Limit: 3' }));
    const store = useChatBookStore();
    await store.start(book, options);
    expect(store.jobs[0]).toMatchObject({ errorKey: 'dailyLimit', errorDetail: 'Limit: 3' });
  });

  it('removes the server book when the job is cancelled during the upload', async () => {
    let finish: (s: ChatBookResponse) => void = () => undefined;
    vi.mocked(api.create).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const store = useChatBookStore();
    const started = store.start(book, options);
    await vi.waitFor(() => expect(api.create).toHaveBeenCalled());
    store.cancel(store.jobs[0].id);
    finish(status());
    await started;
    expect(store.jobs).toHaveLength(0);
    expect(api.remove).toHaveBeenCalledWith('server-1');
  });

  it('restores jobs after a restart', async () => {
    await useChatBookStore().start(book, options);
    useChatBookStore().stopPolling();
    setActivePinia(createPinia());
    const store = useChatBookStore();
    store.init();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.jobs[0].serverId).toBe('server-1');
    expect(api.getStatus).toHaveBeenCalledWith('server-1', 'epub');
  });
});

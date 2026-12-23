import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import {
  deleteStoredCover,
  recoverCover,
  saveNativeCover,
} from '../../../app/services/covers/coverStorage';
import { CoverTaskQueue } from '../../../app/services/covers/CoverTaskQueue';

const COVER_KEY = 'bookstery_cover_book-1';
const FILE = { path: 'public/covers/book-1.webp', directory: Directory.Data };

describe('cover storage on Android', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'convertFileSrc').mockImplementation(
      (path) => `https://localhost/_capacitor_file_${path.replace('file://', '')}`,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('saves a cover as a file and drops its copy from the browser storage', async () => {
    localStorage.setItem(COVER_KEY, 'data:image/webp;base64,old');
    vi.spyOn(Filesystem, 'writeFile').mockResolvedValue({ uri: 'file:///data/book-1.webp' });

    const coverPath = await saveNativeCover('book-1', 'AAAA');

    expect(coverPath).toBe('https://localhost/_capacitor_file_/data/book-1.webp');
    expect(localStorage.getItem(COVER_KEY)).toBeNull();
  });

  it('moves a cover of an older version from the browser storage to a file', async () => {
    localStorage.setItem(COVER_KEY, 'data:image/webp;base64,BBBB');
    vi.spyOn(Filesystem, 'stat').mockRejectedValue(new Error('File does not exist'));
    const write = vi
      .spyOn(Filesystem, 'writeFile')
      .mockResolvedValue({ uri: 'file:///data/book-1.webp' });

    expect(await recoverCover('book-1')).toContain('/data/book-1.webp');
    expect(write).toHaveBeenCalledWith({ ...FILE, data: 'BBBB', recursive: true });
  });

  it('returns null when an older version left no cover', async () => {
    vi.spyOn(Filesystem, 'stat').mockRejectedValue(new Error('File does not exist'));
    expect(await recoverCover('book-1')).toBeNull();
  });

  it('deletes every file of the cover', async () => {
    const remove = vi.spyOn(Filesystem, 'deleteFile').mockRejectedValue(new Error('missing'));
    await deleteStoredCover('book-1');
    expect(remove).toHaveBeenCalledWith(FILE);
    expect(remove).toHaveBeenCalledWith({ path: 'covers/book-1.webp', directory: Directory.Data });
  });
});

describe('CoverTaskQueue', () => {
  it('runs one job at a time and one job per book', async () => {
    const queue = new CoverTaskQueue();
    let running = 0;
    let highest = 0;
    const job = vi.fn(async () => {
      highest = Math.max(highest, ++running);
      await Promise.resolve();
      running--;
      return 'cover.webp';
    });

    const results = await Promise.all([
      queue.run('a', job),
      queue.run('a', job),
      queue.run('b', job),
    ]);

    expect(results).toEqual(['cover.webp', 'cover.webp', 'cover.webp']);
    expect(job).toHaveBeenCalledTimes(2);
    expect(highest).toBe(1);
  });

  it('reports made covers, and remembers books without one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const queue = new CoverTaskQueue();
    const listener = vi.fn();
    queue.setListener(listener);

    await queue.run('broken', () => Promise.reject(new Error('damaged file')));
    await queue.run('good', () => Promise.resolve('good.webp'));

    expect(queue.isWorthTrying('broken')).toBe(false);
    expect(queue.isWorthTrying('good')).toBe(true);
    expect(listener.mock.calls).toEqual([['good', 'good.webp']]);
  });
});

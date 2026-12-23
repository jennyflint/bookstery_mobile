import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useReadingProgress } from '~/composables/useReadingProgress';
import { useLibraryStore } from '~/stores/libraryStore';
import type { ReaderLocation } from '~/types';

const queueProgress = vi.fn().mockResolvedValue(undefined);
vi.mock('~/composables/useBookSync', () => ({
  useBookSync: () => ({ queueProgress }),
}));

const at = (page: number): ReaderLocation => ({ locator: String(page), progressPercentage: page });

describe('useReadingProgress', () => {
  let updateProgress: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    updateProgress = vi.fn().mockResolvedValue(undefined);
    useLibraryStore().updateProgress = updateProgress as never;
    queueProgress.mockClear();
  });

  afterEach(async () => {
    await useReadingProgress().flushProgress();
    vi.useRealTimers();
  });

  it('writes only the latest of many quick changes', async () => {
    const { startProgress, trackProgress } = useReadingProgress();
    startProgress('scrolled', at(1));
    for (let page = 2; page <= 40; page++) trackProgress('scrolled', at(page));
    expect(updateProgress).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(updateProgress.mock.calls).toEqual([['scrolled', '40', 40]]);
    expect(queueProgress.mock.calls).toEqual([['scrolled', '40', 40]]);
  });

  it('keeps saving during a long scroll', async () => {
    const { startProgress, trackProgress } = useReadingProgress();
    startProgress('long', at(1));
    for (let page = 2; page <= 50; page++) {
      trackProgress('long', at(page));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(updateProgress.mock.calls.length).toBeGreaterThan(1);
    expect(updateProgress.mock.calls.length).toBeLessThan(6);
  });

  it('does not write a position that did not change', async () => {
    const { startProgress, trackProgress, flushProgress } = useReadingProgress();
    startProgress('opened', at(7));
    trackProgress('opened', at(7));
    await flushProgress();
    expect(updateProgress).not.toHaveBeenCalled();
  });

  it('ignores an engine that has no position yet', async () => {
    const { startProgress, trackProgress, flushProgress } = useReadingProgress();
    startProgress('empty', at(7));
    trackProgress('empty', { locator: '', progressPercentage: 0 });
    await flushProgress();
    expect(updateProgress).not.toHaveBeenCalled();
  });

  it('flush waits until the position is written, and a failed one is written again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { startProgress, trackProgress, flushProgress } = useReadingProgress();
    startProgress('failing', at(1));
    updateProgress.mockRejectedValueOnce(new Error('database is locked'));
    trackProgress('failing', at(2));
    await flushProgress();
    expect(queueProgress).not.toHaveBeenCalled();

    trackProgress('failing', at(2));
    await flushProgress();
    expect(queueProgress).toHaveBeenCalledWith('failing', '2', 2);
    warn.mockRestore();
  });
});

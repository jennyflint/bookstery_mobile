import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useAiReader } from '~/composables/useAiReader';
import { useAiStore } from '~/stores/aiStore';
import { useReaderStore } from '~/stores/readerStore';
import type { ReaderTextSource } from '~/types';

describe('useAiReader', () => {
  const page = 'Anna crossed the bridge. Anna met Petro at the old mill. It was late.';

  function setup(source: ReaderTextSource | null, apiKey: string | null = 'key') {
    const aiStore = useAiStore();
    aiStore.isInitialized = true;
    aiStore.settings.api_key = apiKey;
    useReaderStore().registerTextSource(source);
    const openAssistant = vi.spyOn(aiStore, 'openAssistant').mockResolvedValue();
    const lookup = vi.spyOn(aiStore, 'lookupWordInDictionary').mockResolvedValue();
    return { aiStore, openAssistant, lookup, reader: useAiReader() };
  }

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('sends the visible text around the selection', async () => {
    const { openAssistant, reader } = setup({
      getVisibleText: () => page,
      getCurrentPageText: () => 'the whole book',
    });
    await reader.triggerCharacter('Anna', 'Anna met Petro at the old mill.');
    expect(openAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        promptType: 'character',
        selectedText: 'Anna',
        surroundingContext: page,
      }),
    );
  });

  it('uses the page text of engines without getVisibleText', async () => {
    const { openAssistant, reader } = setup({ getCurrentPageText: async () => page });
    await reader.triggerExplain('Petro');
    expect(openAssistant.mock.calls[0]?.[0].surroundingContext).toBe(page);
  });

  it('looks a word up in its own sentence', async () => {
    const { lookup, reader } = setup({ getVisibleText: () => page });
    await reader.triggerDictionary('mill', 'Anna met Petro at the old mill.');
    expect(lookup.mock.calls[0]?.[0].contextSentence).toBe('Anna met Petro at the old mill.');
  });

  it('summarizes the previous chapter', async () => {
    const { openAssistant, reader } = setup({
      getRecapText: async () => ({ title: 'Chapter 1', text: 'What happened.' }),
    });
    await reader.triggerChapterTldr();
    expect(openAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        promptType: 'tldr',
        chapterTitle: 'Chapter 1',
        previousChapterText: 'What happened.',
      }),
    );
  });

  it('shows a message instead of asking the model when there is no text', async () => {
    const { aiStore, openAssistant, reader } = setup({ getRecapText: async () => null });
    await reader.triggerChapterTldr();
    expect(openAssistant).not.toHaveBeenCalled();
    expect(aiStore.isSheetOpen).toBe(true);
    expect(aiStore.lastError).toBeTruthy();
  });

  it('asks for a key before reading the book', async () => {
    const getRecapText = vi.fn();
    const { aiStore, reader } = setup({ getRecapText }, null);
    await reader.triggerChapterTldr();
    expect(getRecapText).not.toHaveBeenCalled();
    expect(aiStore.isOnboardingModalOpen).toBe(true);
  });
});

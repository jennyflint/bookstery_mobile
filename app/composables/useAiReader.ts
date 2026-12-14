import { useAiStore } from '../stores/aiStore';
import { useReaderStore } from '../stores/readerStore';
import { useHighlightStore } from '../stores/highlightStore';
import { buildSelectionContext } from '../services/ai/selectionContext';
import type { AiPromptType, AiRequestContext, BookTextExcerpt, HighlightColor } from '../types';

export function useAiReader() {
  const aiStore = useAiStore();
  const readerStore = useReaderStore();
  const highlightStore = useHighlightStore();
  const { locale, t } = useI18n();

  /** Text the user sees now; empty for pages without text. */
  const getVisibleBookText = async (): Promise<string> => {
    const source = readerStore.textSource;
    try {
      const text = source?.getVisibleText
        ? await source.getVisibleText()
        : await source?.getCurrentPageText?.();
      return text ?? '';
    } catch (err) {
      console.warn('[useAiReader] Failed to read the visible book text:', err);
      return '';
    }
  };

  const triggerAiAction = async (
    promptType: AiPromptType,
    selectedText: string,
    sentence?: string,
  ): Promise<void> => {
    const context: AiRequestContext = {
      bookId: readerStore.currentBook?.id,
      bookTitle: readerStore.currentBook?.title,
      promptType,
      selectedText,
      surroundingContext: buildSelectionContext(
        await getVisibleBookText(),
        selectedText,
        sentence,
      ),
      locale: locale.value,
    };

    await aiStore.openAssistant(context);
  };

  /** `sentence` is the sentence of the selection, taken before the selection is dismissed. */
  const triggerExplain = async (selectedText: string, sentence?: string): Promise<void> => {
    await triggerAiAction('explain', selectedText, sentence);
  };

  const triggerCharacter = async (selectedText: string, sentence?: string): Promise<void> => {
    await triggerAiAction('character', selectedText, sentence);
  };

  const triggerDictionary = async (selectedText: string, sentence?: string): Promise<void> => {
    // The sentence is also saved to the vocabulary, so it is preferred to a wider excerpt.
    const hasSentence = !!sentence && sentence.trim() !== selectedText.trim();
    await aiStore.lookupWordInDictionary({
      word: selectedText,
      contextSentence: hasSentence
        ? sentence
        : buildSelectionContext(await getVisibleBookText(), selectedText),
      bookId: readerStore.currentBook?.id,
      bookTitle: readerStore.currentBook?.title,
    });
  };

  const triggerAskInChat = async (selectedText: string) => {
    if (!readerStore.currentBook?.id) return;
    await aiStore.openChat(readerStore.currentBook.id, selectedText);
  };

  const triggerChapterTldr = async (): Promise<void> => {
    await aiStore.init();
    if (!aiStore.isConfigured) {
      aiStore.openOnboardingModal();
      return;
    }

    let recap: BookTextExcerpt | null = null;
    try {
      recap = (await readerStore.textSource?.getRecapText?.()) ?? null;
    } catch (err) {
      console.warn('[useAiReader] Failed to read the previous chapter:', err);
    }

    // Without book text the model would invent the plot.
    if (!recap?.text.trim()) {
      aiStore.showAssistantError('tldr', t('ai.noBookText'));
      return;
    }

    await aiStore.openAssistant({
      bookId: readerStore.currentBook?.id,
      bookTitle: readerStore.currentBook?.title,
      promptType: 'tldr',
      chapterTitle: recap.title ?? undefined,
      previousChapterText: recap.text,
      surroundingContext: recap.text,
      locale: locale.value,
    });
  };

  const saveAiResponseAsNote = async (color: HighlightColor = 'purple'): Promise<boolean> => {
    if (!aiStore.currentOutput.trim() || !readerStore.currentBook) {
      return false;
    }

    const noteContent = `[AI ${aiStore.currentPromptType?.toUpperCase()}]: ${aiStore.currentOutput}`;
    const textToHighlight = aiStore.currentSelectionText || readerStore.currentBook.title;

    if (highlightStore.selectedHighlight) {
      await highlightStore.updateHighlightNote(highlightStore.selectedHighlight.id, noteContent);
      return true;
    }

    highlightStore.setActiveSelection({
      text: textToHighlight,
      locator: readerStore.selection?.locator || readerStore.locator || '1',
      format: readerStore.currentBook.format,
      x: readerStore.selection?.x ?? window.innerWidth / 2,
      y: readerStore.selection?.y ?? 120,
      width: readerStore.selection?.width,
      height: readerStore.selection?.height,
      blockId: readerStore.selection?.blockId,
      partType: readerStore.selection?.partType,
      startOffset: readerStore.selection?.startOffset,
      endOffset: readerStore.selection?.endOffset,
    });

    await highlightStore.createHighlight(color, noteContent);
    return true;
  };

  return {
    aiStore,
    triggerExplain,
    triggerCharacter,
    triggerDictionary,
    triggerAskInChat,
    triggerChapterTldr,
    saveAiResponseAsNote,
    getVisibleBookText,
  };
}

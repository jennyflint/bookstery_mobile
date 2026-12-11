import { onUnmounted, watch, type Ref } from 'vue';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useReaderStore } from '../stores/readerStore';
import { useTranslationStore } from '../stores/translationStore';
import { TranslationService } from '../services/translation/TranslationService';
import { ParagraphTranslationDecorator } from '../services/translation/ParagraphTranslationDecorator';

/**
 * Shows a floating Google Translate button next to the paragraph being read inside the given
 * (non-transformed) reader viewport while the "paragraph translation" setting is enabled.
 */
export function useParagraphTranslation(rootRef: Ref<HTMLElement | null>): void {
  const settingsStore = useSettingsStore();
  const readerStore = useReaderStore();
  const translationStore = useTranslationStore();
  /** The open book's translation language, or the app-wide one (shared with the selection translator). */
  const targetLanguage = (): string => translationStore.languageFor(readerStore.currentBook?.id);
  void translationStore.init();
  const { t, locale } = useI18n();
  const translationService = TranslationService.getInstance();
  let decorator: ParagraphTranslationDecorator | null = null;

  const stop = (): void => {
    try {
      decorator?.detach();
    } catch (err) {
      console.warn('[ParagraphTranslation] Failed to stop:', err);
    }
    decorator = null;
  };

  const start = (root: HTMLElement): void => {
    // The translation UI is optional: it must never break mounting the reader.
    try {
      startDecorator(root);
    } catch (err) {
      console.warn('[ParagraphTranslation] Failed to start:', err);
      stop();
    }
  };

  const startDecorator = (root: HTMLElement): void => {
    decorator = new ParagraphTranslationDecorator(
      async (text: string) => {
        const result = await translationService.translateText(text, targetLanguage());
        return result.translatedText;
      },
      {
        translate: t('reader.paragraphTranslate'),
        hide: t('reader.paragraphTranslateHide'),
        loading: t('reader.paragraphTranslateLoading'),
        error: t('reader.paragraphTranslateError'),
        rateLimited: t('reader.paragraphTranslateRateLimited'),
        offline: t('reader.paragraphTranslateOffline'),
        openedExternally: t('reader.paragraphTranslateOpenedExternally'),
        close: t('reader.paragraphTranslateClose'),
      },
      settingsStore.paragraphTranslationPosition,
      {
        isRateLimited: () => translationService.isRateLimited(),
        markRateLimited: () => translationService.markRateLimited(),
        openExternal: (text: string) => translationService.openInGoogleTranslate(text, targetLanguage()),
      },
    );
    decorator.attach(root);
  };

  watch(
    [
      () => settingsStore.paragraphTranslation,
      () => settingsStore.paragraphTranslationPosition,
      rootRef,
      locale,
      // Restart on target change: the decorator caches translations per paragraph text.
      targetLanguage,
    ],
    () => {
      stop();
      // Read sources by name (not by tuple position) so adding a source can't shift them.
      const root = rootRef.value;
      if (settingsStore.paragraphTranslation && root) {
        start(root);
      }
    },
    { immediate: true, flush: 'post' },
  );

  onUnmounted(stop);
}

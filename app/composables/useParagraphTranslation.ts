import { onUnmounted, watch, type Ref } from 'vue';
import { useSettingsStore } from '../stores/useSettingsStore';
import { TranslationService } from '../services/translation/TranslationService';
import { ParagraphTranslationDecorator } from '../services/translation/ParagraphTranslationDecorator';

const TARGET_LANGUAGE = 'uk';

/**
 * Shows a floating Google Translate button next to the paragraph being read inside the given
 * (non-transformed) reader viewport while the "paragraph translation" setting is enabled.
 */
export function useParagraphTranslation(rootRef: Ref<HTMLElement | null>): void {
  const settingsStore = useSettingsStore();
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
        const result = await translationService.translateText(text, TARGET_LANGUAGE);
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
        openExternal: (text: string) => translationService.openInGoogleTranslate(text, TARGET_LANGUAGE),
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

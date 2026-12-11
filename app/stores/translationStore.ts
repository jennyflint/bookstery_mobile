import { defineStore } from 'pinia';
import { useAiStore } from './aiStore';
import {
  DEFAULT_TRANSLATION_LANGUAGE,
  isTranslationLanguage,
  resolveTranslationLanguage,
} from '../services/translation/languages';
import {
  loadBookTranslationLanguages,
  saveBookTranslationLanguages,
} from '../services/translation/BookTranslationLanguageStorage';
import type { BookTranslationLanguages } from '../types/translation';

/**
 * Translation language choice: an optional app-wide value (kept in the AI settings record) plus
 * optional per-book overrides. Without a choice, translations follow the interface language.
 */
export const useTranslationStore = defineStore('translation', {
  state: () => ({
    bookLanguages: loadBookTranslationLanguages() as BookTranslationLanguages,
    /** Current UI locale, kept in sync by the translation-locale plugin. */
    interfaceLanguage: DEFAULT_TRANSLATION_LANGUAGE,
  }),

  getters: {
    /** Language picked in settings; empty when the user has not chosen one. */
    chosenLanguage(): string {
      const code = useAiStore().settings.target_language;
      return isTranslationLanguage(code) ? code : '';
    },

    /** Language used for books without their own choice. */
    appLanguage(state): string {
      return resolveTranslationLanguage(
        undefined,
        useAiStore().settings.target_language,
        state.interfaceLanguage,
      );
    },

    /** Language to translate into for the given book. */
    languageFor(state): (bookId?: string | null) => string {
      return (bookId) =>
        resolveTranslationLanguage(
          bookId ? state.bookLanguages[bookId] : undefined,
          useAiStore().settings.target_language,
          state.interfaceLanguage,
        );
    },
  },

  actions: {
    /** Loads the saved app-wide language. */
    async init(): Promise<void> {
      await useAiStore().init();
    },

    /** Passing `null` makes translations follow the interface language again. */
    async setAppLanguage(code: string | null): Promise<void> {
      const aiStore = useAiStore();
      await aiStore.init();
      await aiStore.saveSettings({ target_language: isTranslationLanguage(code) ? code : '' });
    },

    setInterfaceLanguage(locale: string): void {
      this.interfaceLanguage = locale;
    },

    /** Passing `null` makes the book follow the app-wide language again. */
    setBookLanguage(bookId: string, code: string | null): void {
      const next = { ...this.bookLanguages };
      if (isTranslationLanguage(code)) {
        next[bookId] = code;
      } else {
        delete next[bookId];
      }
      this.bookLanguages = next;
      saveBookTranslationLanguages(next);
    },
  },
});

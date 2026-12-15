import { defineStore } from 'pinia';
import { SqliteService } from '../services/database/SqliteService';
import { TranslationService } from '../services/translation/TranslationService';
import {
  getVocabularyBooks,
  matchesVocabularySearch,
} from '../services/dictionary/vocabularyMerge';
import { resolveVocabularyLanguages } from '../services/dictionary/vocabularyLanguage';
import { cleanContextSentence } from '../services/dictionary/clozeGame';
import type { DictionaryItem, TranslationResult, VocabularyWordRecord } from '../types';

export const useDictionaryStore = defineStore('dictionary', {
  state: () => ({
    items: [] as DictionaryItem[],
    vocabularyWords: [] as VocabularyWordRecord[],
    activeTranslation: null as TranslationResult | null,
    isLoading: false,
    selectedTargetLang: 'uk',
    selectedBookFilter: '' as string,
    searchQuery: '',
  }),

  getters: {
    uniqueBooks(state): { id: string; title: string }[] {
      const map = new Map<string, string>();
      for (const v of state.vocabularyWords) {
        for (const book of getVocabularyBooks(v)) {
          if (book.id && book.title) {
            map.set(book.id, book.title);
          }
        }
      }
      return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
    },

    /** Language code of every word by its id; for older words it is a guess. */
    wordLanguages(state): Map<number, string> {
      const languages = new Map<number, string>();
      for (const { record, sourceLang } of resolveVocabularyLanguages(state.vocabularyWords)) {
        // The newest meaning comes first and decides.
        if (record.id !== undefined && sourceLang && !languages.has(record.id)) {
          languages.set(record.id, sourceLang);
        }
      }
      return languages;
    },

    filteredVocabulary(state): VocabularyWordRecord[] {
      let result = state.vocabularyWords;
      if (state.selectedBookFilter) {
        result = result.filter((item) =>
          getVocabularyBooks(item).some((book) => book.id === state.selectedBookFilter),
        );
      }
      if (state.searchQuery.trim()) {
        result = result.filter((item) => matchesVocabularySearch(item, state.searchQuery));
      }
      return result;
    },
  },

  actions: {
    async loadAll(): Promise<void> {
      this.isLoading = true;
      try {
        const sqlite = SqliteService.getInstance();
        await sqlite.init();
        await sqlite.migrateDictionaryHistoryToVocabulary();
        await sqlite.mergeDuplicateVocabularyWords();
        await this.loadVocabulary();
      } finally {
        this.isLoading = false;
      }
    },

    async loadVocabulary(bookId?: string, search?: string): Promise<void> {
      const sqlite = SqliteService.getInstance();
      await sqlite.init();
      this.vocabularyWords = await sqlite.getVocabularyWords(bookId, search);
    },

    async deleteVocabularyWord(id: number): Promise<void> {
      const sqlite = SqliteService.getInstance();
      await sqlite.deleteVocabularyWord(id);
      this.vocabularyWords = this.vocabularyWords.filter((w) => w.id !== id);
    },

    async loadHistory(): Promise<void> {
      this.isLoading = true;
      try {
        const sqlite = SqliteService.getInstance();
        this.items = await sqlite.getDictionaryHistory();
      } finally {
        this.isLoading = false;
      }
    },

    async saveTranslatedWord(
      sourceText: string,
      translatedText: string,
      bookId: string | null = null,
      bookTitle: string | null = null,
      phonetic: string | null = null,
      sourceLang: string | null = null,
      targetLang: string | null = null,
      contextSentence: string | null = null,
    ): Promise<number> {
      const sqlite = SqliteService.getInstance();
      await sqlite.init();

      let resolvedTitle = bookTitle;
      if (!resolvedTitle && bookId) {
        const book = await sqlite.getBookById(bookId);
        resolvedTitle = book?.title || null;
      }

      const wordRecord: Omit<VocabularyWordRecord, 'id'> = {
        book_id: bookId,
        book_title: resolvedTitle,
        word: sourceText.trim(),
        lemma: null,
        part_of_speech: null,
        phonetic,
        translation: translatedText.trim(),
        contextual_definition: translatedText.trim(),
        general_definition: null,
        synonyms_json: null,
        example_sentence: null,
        // Kept for gap-fill practice; dropped when it is not a real context of the word.
        context_sentence: cleanContextSentence(sourceText, contextSentence),
        created_at: Date.now(),
        // `auto` means that the translator did not report the language.
        source_lang: sourceLang === 'auto' ? null : sourceLang,
        target_lang: targetLang,
      };

      const id = await sqlite.saveVocabularyWord(wordRecord);
      // Reloaded because the word may have been merged into an existing entry.
      this.vocabularyWords = await sqlite.getVocabularyWords();
      return id;
    },

    async translate(
      text: string,
      targetLang: string = 'uk',
      bookId: string | null = null,
      bookTitle: string | null = null,
    ): Promise<TranslationResult> {
      this.isLoading = true;
      try {
        const translationService = TranslationService.getInstance();
        const result = await translationService.translateText(text, targetLang);
        this.activeTranslation = result;

        if (result.translatedText) {
          await this.saveTranslatedWord(
            result.sourceText,
            result.translatedText,
            bookId,
            bookTitle,
            result.phonetic,
            result.sourceLang,
            result.targetLang,
          );
        }
        return result;
      } finally {
        this.isLoading = false;
      }
    },

    async deleteItem(id: number): Promise<void> {
      const sqlite = SqliteService.getInstance();
      await sqlite.deleteDictionaryItem(id);
      this.items = this.items.filter((item) => item.id !== id);
    },

    clearActive(): void {
      this.activeTranslation = null;
    },

    setTargetLang(lang: string): void {
      this.selectedTargetLang = lang;
    },

    setBookFilter(bookId: string): void {
      this.selectedBookFilter = bookId;
    },

    setSearchQuery(q: string): void {
      this.searchQuery = q;
    },
  },
});

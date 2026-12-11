import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useAiStore } from '../../../app/stores/aiStore';
import { useTranslationStore } from '../../../app/stores/translationStore';
import { TRANSLATION_LANGUAGES } from '../../../app/services/translation/languages';
import { loadBookTranslationLanguages } from '../../../app/services/translation/BookTranslationLanguageStorage';

describe('translationStore', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('does not offer Russian or Belarusian', () => {
    const codes = TRANSLATION_LANGUAGES.map((lang) => lang.code);
    expect(codes).not.toContain('ru');
    expect(codes).not.toContain('be');
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('prefers the book language over the app language and can reset it', () => {
    const store = useTranslationStore();
    useAiStore().settings.target_language = 'de';

    store.setBookLanguage('book-1', 'ja');
    expect(store.languageFor('book-1')).toBe('ja');
    expect(store.languageFor('book-2')).toBe('de');
    expect(loadBookTranslationLanguages()).toEqual({ 'book-1': 'ja' });

    store.setBookLanguage('book-1', null);
    expect(store.languageFor('book-1')).toBe('de');
    expect(loadBookTranslationLanguages()).toEqual({});
  });

  it('follows the interface language until one is chosen', async () => {
    const store = useTranslationStore();
    store.setInterfaceLanguage('en');
    expect(store.chosenLanguage).toBe('');
    expect(store.languageFor('book-1')).toBe('en');

    await store.setAppLanguage('de');
    expect(store.languageFor('book-1')).toBe('de');

    await store.setAppLanguage(null);
    expect(store.chosenLanguage).toBe('');
    expect(store.languageFor('book-1')).toBe('en');
  });

  it('ignores unsupported codes', () => {
    const store = useTranslationStore();
    useAiStore().settings.target_language = 'ru';

    store.setBookLanguage('book-1', 'ru');
    expect(store.languageFor('book-1')).toBe('uk');
  });
});

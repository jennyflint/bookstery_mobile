import type { BookTranslationLanguages } from '../../types/translation';
import { isTranslationLanguage } from './languages';

export const BOOK_TRANSLATION_LANGUAGES_KEY = 'bookstery_book_translation_languages';

export function loadBookTranslationLanguages(): BookTranslationLanguages {
  if (typeof localStorage === 'undefined') return {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(BOOK_TRANSLATION_LANGUAGES_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] =>
        isTranslationLanguage(entry[1]),
      ),
    );
  } catch {
    return {};
  }
}

export function saveBookTranslationLanguages(languages: BookTranslationLanguages): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(BOOK_TRANSLATION_LANGUAGES_KEY, JSON.stringify(languages));
  } catch {
    // Storage quota or security error: the choice still applies for this session.
  }
}

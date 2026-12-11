import type { TranslationLanguage } from '../../types/translation';
import languages from './languages.json';

export const DEFAULT_TRANSLATION_LANGUAGE = 'uk';

/** Languages supported by Google Translate. Russian and Belarusian are intentionally not offered. */
export const TRANSLATION_LANGUAGES: readonly TranslationLanguage[] = languages;

const LANGUAGES_BY_CODE = new Map(TRANSLATION_LANGUAGES.map((lang) => [lang.code, lang]));

export function isTranslationLanguage(code: unknown): code is string {
  return typeof code === 'string' && LANGUAGES_BY_CODE.has(code);
}

/** English name of a language, falling back to the code itself. */
export function getTranslationLanguageName(code: string): string {
  return LANGUAGES_BY_CODE.get(code)?.name ?? code;
}

/**
 * The book override wins over the language chosen in settings; with neither, the interface
 * language of the app is used. Unsupported codes are ignored.
 */
export function resolveTranslationLanguage(
  bookLanguage: string | undefined,
  chosenLanguage: string | undefined,
  interfaceLanguage: string,
): string {
  const match = [bookLanguage, chosenLanguage, interfaceLanguage].find(isTranslationLanguage);
  return match ?? DEFAULT_TRANSLATION_LANGUAGE;
}

/** A language the reader can translate into. */
export interface TranslationLanguage {
  /** Google Translate language code. */
  code: string;
  /** English name, used in AI prompts and as a search term. */
  name: string;
  /** Name of the language written in the language itself. */
  nativeName: string;
}

/** A language entry ready to be shown in a select. */
export interface TranslationLanguageOption {
  code: string;
  label: string;
}

/** Per-book translation language overrides, keyed by book id. */
export type BookTranslationLanguages = Record<string, string>;

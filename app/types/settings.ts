export type ScreenOrientationMode = 'auto' | 'portrait' | 'landscape';

export interface ScreenControlSettings {
  keepScreenAwake: boolean;
  orientationLock: ScreenOrientationMode;
  applyOrientationOnlyInReader: boolean;
  fontSize?: number;
  volumeKeyPageTurn?: boolean;
  invertVolumeKeys?: boolean;
  paginationMode?: import('./index').ReaderPaginationMode;
  /** Shows a small Google Translate button next to every paragraph in the reader. */
  paragraphTranslation?: boolean;
  /** Where the paragraph translation is shown relative to the original text. */
  paragraphTranslationPosition?: ParagraphTranslationPosition;
}

export type ParagraphTranslationPosition = 'above' | 'below';

/** Localized strings used by the in-reader paragraph translation UI. */
export interface ParagraphTranslationLabels {
  translate: string;
  hide: string;
  loading: string;
  error: string;
  /** Shown when Google answers 429 (too many requests). */
  rateLimited: string;
  /** Shown when the device is offline or the request timed out. */
  offline: string;
  close: string;
}

/** Translates a single paragraph of plain text and resolves with the translated text. */
export type ParagraphTranslateFn = (text: string) => Promise<string>;

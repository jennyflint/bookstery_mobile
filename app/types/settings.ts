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
  /** Shown when the paragraph was handed over to the external Google Translate app/site. */
  openedExternally: string;
  close: string;
}

/** Fallback used when Google's free endpoint rate-limits the app. */
export interface ParagraphTranslationFallback {
  /** True while the rate-limit cooldown is active (no API requests should be sent). */
  isRateLimited(): boolean;
  /** Starts the cooldown after Google rejected a request. */
  markRateLimited(): void;
  /** Copies the text and opens it in the Google Translate app (or website). */
  openExternal(text: string): Promise<void>;
}

/** Translates a single paragraph of plain text and resolves with the translated text. */
export type ParagraphTranslateFn = (text: string) => Promise<string>;

import { Clipboard } from '@capacitor/clipboard';
import { SqliteService } from '../database/SqliteService';
import type { TranslationResult } from '../../types';
import {
  NativeReaderBridge,
  buildGoogleTranslateWebUrl,
  isNativeReaderBridgeAvailable,
} from '../NativeReaderBridge';

/** HTTP failure from the Google Translate endpoint; `status` 429 means Google rate-limited us. */
export class TranslationRequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Translation API request failed with status: ${status}`);
    this.name = 'TranslationRequestError';
    this.status = status;
  }
}

/** How long to stop calling Google's free endpoint after it rate-limits us. */
export const TRANSLATION_RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;
const RATE_LIMIT_STORAGE_KEY = 'bookstery_translation_rate_limited_until';

/** Longest text, in words and characters, worth asking a transcription for. */
const TRANSCRIPTION_MAX_WORDS = 4;
const TRANSCRIPTION_MAX_LENGTH = 60;

function wantsTranscription(text: string): boolean {
  return (
    text.length <= TRANSCRIPTION_MAX_LENGTH && text.split(' ').length <= TRANSCRIPTION_MAX_WORDS
  );
}

/** Messages browsers use for a fetch() that failed at the network / CORS level. */
const FETCH_FAILURE_MESSAGE = /failed to fetch|load failed|networkerror|network request failed/i;

/**
 * True when an error means Google rate-limited us. A 429 page has no CORS headers, so in the
 * WebView it usually surfaces as a generic fetch TypeError while the device is online.
 * Other TypeErrors (programming errors) are not treated as rate limits.
 */
export function isTranslationRateLimitError(err: unknown): boolean {
  if (err instanceof TranslationRequestError) {
    return err.status === 429;
  }
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  return err instanceof TypeError && FETCH_FAILURE_MESSAGE.test(err.message) && isOnline;
}

export class TranslationService {
  private static instance: TranslationService | null = null;
  private sqliteService: SqliteService;

  constructor(sqliteService?: SqliteService) {
    this.sqliteService = sqliteService || SqliteService.getInstance();
  }

  static getInstance(): TranslationService {
    if (!TranslationService.instance) {
      TranslationService.instance = new TranslationService();
    }
    return TranslationService.instance;
  }

  private splitIntoChunks(text: string, maxChunkLength: number = 450): string[] {
    if (text.length <= maxChunkLength) {
      return [text];
    }

    const sentences = text.split(/(?<=[.!?…])\s+/);
    const chunks: string[] = [];
    let currentChunk = '';

    for (const sentence of sentences) {
      if (sentence.length <= maxChunkLength) {
        if (!currentChunk) {
          currentChunk = sentence;
        } else if (currentChunk.length + 1 + sentence.length <= maxChunkLength) {
          currentChunk += ' ' + sentence;
        } else {
          chunks.push(currentChunk);
          currentChunk = sentence;
        }
      } else {
        if (currentChunk) {
          chunks.push(currentChunk);
          currentChunk = '';
        }

        const words = sentence.split(/\s+/);
        for (const word of words) {
          if (word.length > maxChunkLength) {
            if (currentChunk) {
              chunks.push(currentChunk);
              currentChunk = '';
            }
            for (let i = 0; i < word.length; i += maxChunkLength) {
              chunks.push(word.slice(i, i + maxChunkLength));
            }
          } else if (!currentChunk) {
            currentChunk = word;
          } else if (currentChunk.length + 1 + word.length <= maxChunkLength) {
            currentChunk += ' ' + word;
          } else {
            chunks.push(currentChunk);
            currentChunk = word;
          }
        }
      }
    }

    if (currentChunk) {
      chunks.push(currentChunk);
    }

    return chunks;
  }

  private async translateChunk(
    chunk: string,
    targetLang: string,
    sourceLang: string,
    withTranscription: boolean = false,
  ): Promise<{ translatedText: string; detectedSource: string; phonetic: string }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    const baseUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sourceLang}&tl=${targetLang}&dt=t${withTranscription ? '&dt=rm' : ''}`;

    try {
      let response: Response;

      if (chunk.length <= 350) {
        try {
          response = await fetch(`${baseUrl}&q=${encodeURIComponent(chunk)}`, {
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error(`GET request failed: ${response.status}`);
          }
        } catch (err) {
          if (controller.signal.aborted) {
            throw err;
          }
          response = await fetch(baseUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            },
            body: `q=${encodeURIComponent(chunk)}`,
            signal: controller.signal,
          });
        }
      } else {
        try {
          response = await fetch(baseUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            },
            body: `q=${encodeURIComponent(chunk)}`,
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error(`POST request failed: ${response.status}`);
          }
        } catch (err) {
          if (controller.signal.aborted) {
            throw err;
          }
          response = await fetch(`${baseUrl}&q=${encodeURIComponent(chunk)}`, {
            signal: controller.signal,
          });
        }
      }

      if (!response.ok) {
        throw new TranslationRequestError(response.status);
      }

      const json = await response.json();
      let translated = '';
      let detectedSource = sourceLang;
      let phonetic = '';

      if (Array.isArray(json) && Array.isArray(json[0])) {
        for (const segment of json[0]) {
          if (Array.isArray(segment) && typeof segment[0] === 'string') {
            translated += segment[0];
          } else if (withTranscription && Array.isArray(segment) && typeof segment[3] === 'string') {
            // The `dt=rm` segment: [null, null, translation romanized, source pronunciation].
            phonetic = segment[3].trim();
          }
        }
      }

      if (Array.isArray(json) && typeof json[2] === 'string') {
        detectedSource = json[2];
      }

      return {
        translatedText: translated,
        detectedSource,
        phonetic,
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async translateText(
    text: string,
    targetLang: string = 'uk',
    sourceLang: string = 'auto',
  ): Promise<TranslationResult> {
    const trimmed = text.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      return {
        sourceText: '',
        translatedText: '',
        sourceLang,
        targetLang,
      };
    }

    const chunks = this.splitIntoChunks(trimmed, 450);
    const translatedSegments: string[] = [];
    let detectedSource = sourceLang;
    let phonetic = '';
    const withTranscription = wantsTranscription(trimmed);

    for (const chunk of chunks) {
      const result = await this.translateChunk(chunk, targetLang, sourceLang, withTranscription);
      if (result.phonetic) {
        phonetic = `/${result.phonetic}/`;
      }
      if (result.translatedText) {
        translatedSegments.push(result.translatedText.trim());
      }
      if (result.detectedSource && result.detectedSource !== 'auto') {
        detectedSource = result.detectedSource;
      }
    }

    return {
      sourceText: trimmed,
      translatedText: translatedSegments.join(' '),
      sourceLang: detectedSource,
      targetLang,
      ...(phonetic ? { phonetic } : {}),
    };
  }

  async saveToDictionary(
    bookId: string | null,
    sourceText: string,
    translatedText: string,
    sourceLang: string | null = null,
    targetLang: string = 'uk',
    bookTitle: string | null = null,
  ): Promise<number> {
    let resolvedTitle = bookTitle;
    if (!resolvedTitle && bookId) {
      const book = await this.sqliteService.getBookById(bookId);
      resolvedTitle = book?.title || null;
    }
    return await this.sqliteService.saveVocabularyWord({
      book_id: bookId,
      book_title: resolvedTitle,
      word: sourceText.trim(),
      lemma: null,
      part_of_speech: null,
      phonetic: null,
      translation: translatedText.trim(),
      contextual_definition: translatedText.trim(),
      general_definition: null,
      synonyms_json: null,
      example_sentence: null,
      context_sentence: null,
      created_at: Date.now(),
      source_lang: sourceLang === 'auto' ? null : sourceLang,
      target_lang: targetLang,
    });
  }

  /** Timestamp (ms) until which API requests are paused; persisted across app restarts. */
  private rateLimitedUntil = 0;

  isRateLimited(now: number = Date.now()): boolean {
    if (this.rateLimitedUntil === 0 && typeof localStorage !== 'undefined') {
      try {
        this.rateLimitedUntil = Number(localStorage.getItem(RATE_LIMIT_STORAGE_KEY)) || 0;
      } catch {
        // Storage unavailable: keep the in-memory value.
      }
    }
    return now < this.rateLimitedUntil;
  }

  markRateLimited(now: number = Date.now()): void {
    this.rateLimitedUntil = now + TRANSLATION_RATE_LIMIT_COOLDOWN_MS;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(RATE_LIMIT_STORAGE_KEY, String(this.rateLimitedUntil));
      } catch {
        // Storage unavailable: the in-memory cooldown still applies for this session.
      }
    }
  }

  /**
   * Translates via Google's free endpoint unless it is cooling down after a rate limit.
   * On a rate limit (or during the cooldown) the text is copied and opened in Google Translate
   * instead, and `handedOff` is true. Other errors are re-thrown.
   */
  async translateOrHandOff(
    text: string,
    targetLang: string = 'uk',
  ): Promise<{ result: TranslationResult | null; handedOff: boolean }> {
    if (this.isRateLimited()) {
      await this.openInGoogleTranslate(text, targetLang);
      return { result: null, handedOff: true };
    }
    try {
      return { result: await this.translateText(text, targetLang), handedOff: false };
    } catch (err) {
      if (!isTranslationRateLimitError(err)) throw err;
      this.markRateLimited();
      await this.openInGoogleTranslate(text, targetLang);
      return { result: null, handedOff: true };
    }
  }

  /** Copies the text to the clipboard and opens it in the Google Translate app (or website). */
  async openInGoogleTranslate(text: string, targetLang: string = 'uk'): Promise<void> {
    try {
      await this.copyToClipboard(text);
    } catch {
      // Copying is a convenience; opening the translator matters more.
    }
    await this.openGoogleTranslateIntent(text, targetLang);
  }

  /**
   * Opens Google Translate with the text prefilled: the Android app via a native share intent,
   * otherwise translate.google.com.
   */
  async openGoogleTranslateIntent(text: string, targetLang: string = 'uk'): Promise<void> {
    const clean = text.trim();
    if (!clean) return;

    if (isNativeReaderBridgeAvailable() && NativeReaderBridge.openGoogleTranslate) {
      try {
        await NativeReaderBridge.openGoogleTranslate({ text: clean, targetLang });
        return;
      } catch (err) {
        console.warn('[TranslationService] Native Google Translate hand-off failed:', err);
      }
    }
    if (typeof window !== 'undefined') {
      window.open(buildGoogleTranslateWebUrl(clean, targetLang), '_blank');
    }
  }

  async getClipboardText(): Promise<string> {
    try {
      const result = await Clipboard.read();
      return result.value || '';
    } catch {
      return '';
    }
  }

  async copyToClipboard(text: string): Promise<void> {
    await Clipboard.write({ string: text });
  }
}

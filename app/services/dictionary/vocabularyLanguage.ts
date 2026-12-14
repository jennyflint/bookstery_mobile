import { detectLanguage } from '../../utils/ttsSegmenter';
import type { ResolvedVocabularySense, VocabularyWordRecord } from '../../types';
import { getVocabularySenses } from './vocabularyMerge';

/** Codes that Google Translate spells differently from the current ISO 639-1 standard. */
const LEGACY_CODES: Record<string, string> = { iw: 'he', jw: 'jv' };

/** Share of one language among the words of a book above which the rest are detection errors. */
const DOMINANT_LANGUAGE_SHARE = 0.8;

/** Real texts in languages with diacritics use them at least this often; loanwords do not. */
const MIN_DIACRITIC_WORD_SHARE = 0.05;

/** Scripts in detection order; kana comes before Han because Japanese uses both. */
const SCRIPTS: ReadonlyArray<readonly [script: string, pattern: RegExp]> = [
  ['latin', /\p{Script=Latin}/u],
  ['cyrillic', /\p{Script=Cyrillic}/u],
  ['ja', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['zh', /\p{Script=Han}/u],
  ['ko', /\p{Script=Hangul}/u],
  ['el', /\p{Script=Greek}/u],
  ['ar', /\p{Script=Arabic}/u],
  ['he', /\p{Script=Hebrew}/u],
  ['hi', /\p{Script=Devanagari}/u],
  ['th', /\p{Script=Thai}/u],
  ['ka', /\p{Script=Georgian}/u],
  ['hy', /\p{Script=Armenian}/u],
];

export function isLanguageCode(code: unknown): code is string {
  return typeof code === 'string' && /^[a-z]{2,3}(-[a-z]{2,4})?$/i.test(code);
}

/** The language without its region ("en-US" → "en"), or null when the code is not usable. */
export function normalizeLanguageCode(code: string | null | undefined): string | null {
  if (!isLanguageCode(code)) return null;
  const base = code.split('-')[0]!.toLowerCase();
  return LEGACY_CODES[base] ?? base;
}

function detectScript(text: string): string {
  return SCRIPTS.find(([, pattern]) => pattern.test(text))?.[0] ?? '';
}

/** A best guess for words saved without a language, based on all the text known about them. */
function guessLanguage(script: string, text: string): string {
  if (script === 'cyrillic') {
    return /[ыэъё]/i.test(text) && !/[іїєґ]/i.test(text) ? 'ru' : 'uk';
  }
  if (script !== 'latin') return script;

  const words = text.split(/\s+/).filter(Boolean);
  const withDiacritics = words.filter((word) => /[À-ɏ]/.test(word)).length;
  if (withDiacritics / words.length < MIN_DIACRITIC_WORD_SHARE) return 'en';
  return normalizeLanguageCode(detectLanguage(text)) ?? 'en';
}

interface LanguageSample {
  /** Samples of one group most likely share a language; null when nothing links them. */
  group: string | null;
  stored: string | null;
  text: string;
  /** Extra text in the same language that makes a guess more reliable. */
  evidence: string;
}

/**
 * Languages of the samples, in the same order. Stored languages are trusted, missing ones are
 * guessed from all the text of the group. With `fixOutliers`, a few samples that disagree with
 * the rest of their group follow the majority: single words are easily misdetected.
 */
function resolveLanguages(samples: LanguageSample[], fixOutliers: boolean): string[] {
  const buckets = new Map<string, number[]>();
  samples.forEach((sample, index) => {
    const key = `${sample.group ?? `#${index}`}|${detectScript(sample.text)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), index]);
  });

  const result: string[] = samples.map(() => '');
  for (const indexes of buckets.values()) {
    const script = detectScript(samples[indexes[0]!]!.text);
    const text = indexes.map((i) => `${samples[i]!.text} ${samples[i]!.evidence}`).join(' ');
    const guess = guessLanguage(script, text);
    const languages = indexes.map((i) => samples[i]!.stored ?? guess);

    const counts = new Map<string, number>();
    for (const language of languages) counts.set(language, (counts.get(language) ?? 0) + 1);
    const [top, count] = [...counts].sort((a, b) => b[1] - a[1])[0]!;
    const isDominant = fixOutliers && count / languages.length >= DOMINANT_LANGUAGE_SHARE;

    indexes.forEach((sampleIndex, i) => {
      result[sampleIndex] = isDominant ? top : languages[i]!;
    });
  }
  return result;
}

/** Every saved meaning of every word together with the languages it connects. */
export function resolveVocabularyLanguages(
  records: VocabularyWordRecord[],
): ResolvedVocabularySense[] {
  const items = records.flatMap((record) =>
    getVocabularySenses(record).map((sense) => ({
      record,
      sense,
      group: record.book_id ?? record.book_title,
      storedTarget: normalizeLanguageCode(sense.target_lang),
    })),
  );
  const sources = resolveLanguages(
    items.map(({ record, sense, group }) => ({
      group,
      stored: normalizeLanguageCode(sense.source_lang),
      text: record.word,
      evidence: sense.context_sentence ?? '',
    })),
    true,
  );
  const targets = resolveLanguages(
    items.map(({ sense, group, storedTarget }) => ({
      group,
      stored: storedTarget,
      text: sense.translation,
      evidence: sense.contextual_definition ?? '',
    })),
    false,
  );
  return items.map(({ record, sense, storedTarget }, index) => {
    const sourceLang = sources[index]!;
    const targetLang = targets[index]!;
    return {
      record,
      sense,
      sourceLang,
      // A translation is in another language, so a guess equal to the source one is wrong.
      targetLang: !storedTarget && targetLang === sourceLang ? null : targetLang,
    };
  });
}

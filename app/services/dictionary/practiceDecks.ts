import type {
  PracticeDeck,
  PracticeEntry,
  ResolvedVocabularySense,
  VocabularyWordRecord,
} from '../../types';
import { resolveVocabularyLanguages } from './vocabularyLanguage';
import { normalizeVocabularyWord } from './vocabularyMerge';
import { cleanContextSentence } from './clozeGame';

/** Longer entries are almost always pasted fragments rather than words. */
const MAX_WORD_LENGTH = 30;

/** A translation longer than this is a phrase, too long to read on a tile. */
const MAX_TRANSLATION_LENGTH = 40;
const MAX_TRANSLATION_WORDS = 4;

/** One word: letters with inner apostrophes or hyphens ("don't", "well-known"), no spaces. */
const SINGLE_WORD = /^\p{L}(?:[\p{L}\p{M}'’-]*[\p{L}\p{M}])?$/u;

/** The word without whitespace runs and the punctuation a selection often catches ("turns,"). */
export function cleanPracticeWord(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** The translation without stray quotes and trailing punctuation; brackets are kept. */
export function cleanPracticeTranslation(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s,.;:!?…«»"“”„]+|[\s,.;:!?…«»"“”„]+$/gu, '');
}

/** True for a single word with a short translation; phrases and sentences are left out. */
export function isPracticeWord(rawWord: string, rawTranslation: string): boolean {
  const word = cleanPracticeWord(rawWord);
  const translation = cleanPracticeTranslation(rawTranslation);
  return (
    word.length >= 2 &&
    word.length <= MAX_WORD_LENGTH &&
    SINGLE_WORD.test(word) &&
    /\p{L}/u.test(translation) &&
    translation.length <= MAX_TRANSLATION_LENGTH &&
    translation.split(' ').length <= MAX_TRANSLATION_WORDS &&
    // An untranslated name would be matched without knowing it.
    normalizeVocabularyWord(word) !== normalizeVocabularyWord(translation)
  );
}

function translationKey(text: string): string {
  return normalizeVocabularyWord(cleanPracticeTranslation(text));
}

/** Sentences with the word, the ones from books first; duplicates and non-matches are dropped. */
function collectSentences(word: string, senses: ResolvedVocabularySense[]): string[] {
  const raw = [
    ...senses.map(({ sense }) => sense.context_sentence),
    ...senses.map(({ sense }) => sense.example_sentence),
  ];
  const result: string[] = [];
  for (const text of raw) {
    const sentence = cleanContextSentence(word, text);
    if (sentence && !result.includes(sentence)) result.push(sentence);
  }
  return result;
}

function toEntry(senses: ResolvedVocabularySense[]): PracticeEntry | null {
  const playable = senses.find(({ record, sense }) =>
    isPracticeWord(record.word, sense.translation),
  );
  if (!playable || typeof playable.record.id !== 'number') return null;
  const word = cleanPracticeWord(playable.record.word);
  return {
    wordId: playable.record.id,
    record: playable.record,
    word,
    phonetic: senses.find(({ sense }) => sense.phonetic)?.sense.phonetic ?? null,
    translation: cleanPracticeTranslation(playable.sense.translation),
    translationKeys: [...new Set(senses.map(({ sense }) => translationKey(sense.translation)))],
    sentences: collectSentences(word, senses),
  };
}

/**
 * Splits the vocabulary into decks by language pair, the largest deck first, so that words of
 * different languages never meet in one game. A word that was translated into two languages
 * belongs to both decks.
 */
export function buildPracticeDecks(records: VocabularyWordRecord[]): PracticeDeck[] {
  const decks = new Map<
    string,
    { deck: PracticeDeck; senses: Map<VocabularyWordRecord, ResolvedVocabularySense[]> }
  >();
  for (const item of resolveVocabularyLanguages(records)) {
    const { sourceLang, targetLang, record } = item;
    if (!sourceLang || sourceLang === targetLang) continue;
    const key = `${sourceLang}>${targetLang ?? ''}`;
    const group = decks.get(key) ?? {
      deck: { key, sourceLang, targetLang, entries: [] },
      senses: new Map<VocabularyWordRecord, ResolvedVocabularySense[]>(),
    };
    decks.set(key, group);
    group.senses.set(record, [...(group.senses.get(record) ?? []), item]);
  }

  return [...decks.values()]
    .map(({ deck, senses }) => ({
      ...deck,
      entries: [...senses.values()].flatMap((wordSenses) => toEntry(wordSenses) ?? []),
    }))
    .filter((deck) => deck.entries.length > 0)
    .sort((a, b) => b.entries.length - a.entries.length);
}

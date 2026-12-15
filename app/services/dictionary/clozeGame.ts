import type { ClozeGap, ClozeQuestion, PracticeEntry } from '../../types';
import { clashes, shuffle, type RandomFn } from './matchGame';

/** The word and up to three distractors. */
export const CLOZE_OPTION_COUNT = 4;

export const CLOZE_SESSION_SIZE = 10;

/** A longer context is cut down to the part around the word. */
export const MAX_CONTEXT_LENGTH = 240;

/** Letters, marks and digits: a match next to one of them is a part of another word. */
const WORD_CHAR = '[\\p{L}\\p{M}\\p{N}]';

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Where `word` occurs in `sentence` as a whole word, ignoring case. */
export function findWordInSentence(
  word: string,
  sentence: string,
): { start: number; end: number } | null {
  const needle = normalizeSpaces(word);
  if (!needle) return null;
  const pattern = new RegExp(
    `(?<!${WORD_CHAR})${escapeRegExp(needle).replace(/ /g, '\\s+')}(?!${WORD_CHAR})`,
    'iu',
  );
  const match = pattern.exec(sentence);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

/** Cuts a long text down to about `maxLength` characters around the given range, at spaces. */
function cropAround(text: string, start: number, end: number, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const side = Math.max(0, Math.floor((maxLength - (end - start)) / 2));
  let from = Math.max(0, start - side);
  let to = Math.min(text.length, end + side);
  if (from > 0) {
    const space = text.indexOf(' ', from);
    from = space >= 0 && space < start ? space + 1 : from;
  }
  if (to < text.length) {
    const space = text.lastIndexOf(' ', to);
    to = space > end ? space : to;
  }
  return `${from > 0 ? '…' : ''}${text.slice(from, to).trim()}${to < text.length ? '…' : ''}`;
}

/**
 * The sentence ready to be saved with a word, or null when it gives no context: it does not
 * contain the word or is just the word itself. A long text is cut down to the part around it.
 */
export function cleanContextSentence(
  word: string,
  sentence: string | null | undefined,
): string | null {
  const text = normalizeSpaces(sentence ?? '');
  const position = findWordInSentence(word, text);
  if (!position) return null;
  const cropped = cropAround(text, position.start, position.end, MAX_CONTEXT_LENGTH);
  const gap = buildClozeGap(word, cropped);
  // Something besides the word and punctuation must remain to be a context.
  return gap && /\p{L}/u.test(gap.before + gap.after) ? cropped : null;
}

/** Splits the sentence around the word, or null when the word is not in it. */
export function buildClozeGap(word: string, sentence: string): ClozeGap | null {
  const position = findWordInSentence(word, sentence);
  if (!position) return null;
  return {
    before: sentence.slice(0, position.start),
    answer: sentence.slice(position.start, position.end),
    after: sentence.slice(position.end),
  };
}

export function hasClozeSentence(entry: PracticeEntry): boolean {
  return entry.sentences.some((sentence) => buildClozeGap(entry.word, sentence) !== null);
}

/**
 * Distractors that cannot be mistaken for a right answer, the ones closest in length to the
 * word first so that the answer does not stand out by its look.
 */
function pickDistractors(
  entry: PracticeEntry,
  deck: PracticeEntry[],
  random: RandomFn,
): PracticeEntry[] {
  const candidates = shuffle(deck, random)
    .filter((candidate) => !clashes(candidate, entry))
    .sort(
      (a, b) =>
        Math.abs(a.word.length - entry.word.length) - Math.abs(b.word.length - entry.word.length),
    );
  const result: PracticeEntry[] = [];
  for (const candidate of candidates) {
    if (result.length >= CLOZE_OPTION_COUNT - 1) break;
    if (!result.some((chosen) => clashes(chosen, candidate))) result.push(candidate);
  }
  return result;
}

/** One question per word that has a sentence and enough distractors in the deck. */
export function buildClozeQuestions(
  words: PracticeEntry[],
  deck: PracticeEntry[],
  random: RandomFn = Math.random,
): ClozeQuestion[] {
  return words.flatMap((entry) => {
    const gaps = entry.sentences.flatMap((sentence) => buildClozeGap(entry.word, sentence) ?? []);
    const gap = gaps[Math.floor(random() * gaps.length)];
    const distractors = pickDistractors(entry, deck, random);
    if (!gap || distractors.length < CLOZE_OPTION_COUNT - 1) return [];
    return [{ entry, gap, options: shuffle([entry, ...distractors], random) }];
  });
}

import type { MatchRound, PracticeEntry } from '../../types';
import { normalizeVocabularyWord } from './vocabularyMerge';

/** Words on one side of the board, with as many translations on the other. */
export const MATCH_PAIRS_PER_ROUND = 5;

export const MATCH_ROUNDS_PER_SESSION = 2;

/** The most words one session covers. */
export const MATCH_SESSION_SIZE = MATCH_PAIRS_PER_ROUND * MATCH_ROUNDS_PER_SESSION;

export type RandomFn = () => number;

/** Fisher-Yates shuffle into a new array. */
export function shuffle<T>(items: readonly T[], random: RandomFn = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** Two entries clash when a translation on the board would fit both words. */
export function clashes(a: PracticeEntry, b: PracticeEntry): boolean {
  return (
    a.wordId === b.wordId ||
    normalizeVocabularyWord(a.word) === normalizeVocabularyWord(b.word) ||
    a.translationKeys.some((key) => b.translationKeys.includes(key))
  );
}

/** Adds candidates that do not clash with the chosen ones until there are `limit` entries. */
function pickDistinct(
  chosen: PracticeEntry[],
  candidates: PracticeEntry[],
  limit: number,
): PracticeEntry[] {
  const result = [...chosen];
  for (const candidate of candidates) {
    if (result.length >= limit) break;
    if (!result.some((entry) => clashes(entry, candidate))) result.push(candidate);
  }
  return result;
}

/** How many words of the deck can be on one board together, up to a full round. */
export function countMatchableEntries(entries: PracticeEntry[]): number {
  return pickDistinct([], entries, MATCH_PAIRS_PER_ROUND).length;
}

/**
 * Splits `words` into rounds. A round that comes out short is topped up with other words of
 * the deck, the ones not used in this session first.
 */
export function buildMatchRounds(
  words: PracticeEntry[],
  deck: PracticeEntry[],
  random: RandomFn = Math.random,
): MatchRound[] {
  const rounds: MatchRound[] = [];
  const used = new Set<number>();
  let queue = [...words];

  while (queue.length > 0 && rounds.length < MATCH_ROUNDS_PER_SESSION) {
    const own = pickDistinct([], queue, MATCH_PAIRS_PER_ROUND);
    queue = queue.filter((entry) => !own.includes(entry));
    const fillers = shuffle(
      deck.filter((entry) => !queue.includes(entry)),
      random,
    ).sort((a, b) => Number(used.has(a.wordId)) - Number(used.has(b.wordId)));
    const entries = pickDistinct(own, fillers, MATCH_PAIRS_PER_ROUND);
    if (entries.length < 2) break;

    entries.forEach((entry) => used.add(entry.wordId));
    rounds.push({
      words: shuffle(entries, random),
      translations: shuffle(entries, random),
    });
  }
  return rounds;
}

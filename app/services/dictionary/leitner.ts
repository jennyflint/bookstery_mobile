import type { VocabularyReviewRecord, VocabularyWordRecord } from '../../types';

/** Days until the next review once a word lands in the box with this index. */
export const LEITNER_INTERVAL_DAYS = [0, 1, 3, 7, 14, 30] as const;

/** The last box: a word that reaches it counts as learned. */
export const LEITNER_MAX_BOX = LEITNER_INTERVAL_DAYS.length - 1;

/** Local midnight `days` days after the day of `now`, so a review is due for that whole day. */
function startOfDayAfter(now: number, days: number): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/**
 * The review state after one answer: a correct answer moves the word one box up and
 * postpones it, a wrong one sends it back to the first box and makes it due at once.
 */
export function scheduleReview(
  previous: VocabularyReviewRecord | undefined,
  wordId: number,
  correct: boolean,
  now: number,
): VocabularyReviewRecord {
  const box = correct ? Math.min((previous?.box ?? 0) + 1, LEITNER_MAX_BOX) : 0;
  return {
    word_id: wordId,
    box,
    due_at: correct ? startOfDayAfter(now, LEITNER_INTERVAL_DAYS[box] ?? 0) : now,
    last_reviewed_at: now,
    correct_count: (previous?.correct_count ?? 0) + (correct ? 1 : 0),
    wrong_count: (previous?.wrong_count ?? 0) + (correct ? 0 : 1),
  };
}

/** A word that was never reviewed is due at once. */
export function isReviewDue(review: VocabularyReviewRecord | undefined, now: number): boolean {
  return !review || review.due_at <= now;
}

export function isWordLearned(review: VocabularyReviewRecord | undefined): boolean {
  return (review?.box ?? 0) >= LEITNER_MAX_BOX;
}

type WithId = VocabularyWordRecord & { id: number };

function hasId(word: VocabularyWordRecord): word is WithId {
  return typeof word.id === 'number';
}

/**
 * Words to review now. Words already being learned come first, most overdue first;
 * then new words, the ones added most often (the hardest to remember) first.
 */
export function selectDueWords(
  words: VocabularyWordRecord[],
  reviews: Record<number, VocabularyReviewRecord>,
  now: number,
  limit: number,
): WithId[] {
  const due = words.filter(hasId).filter((word) => isReviewDue(reviews[word.id], now));
  const reviewed = due
    .filter((word) => reviews[word.id])
    .sort((a, b) => (reviews[a.id]?.due_at ?? 0) - (reviews[b.id]?.due_at ?? 0));
  const fresh = due
    .filter((word) => !reviews[word.id])
    .sort((a, b) => (b.repeat_count || 1) - (a.repeat_count || 1) || a.created_at - b.created_at);
  return [...reviewed, ...fresh].slice(0, limit);
}

export function countDueWords(
  words: VocabularyWordRecord[],
  reviews: Record<number, VocabularyReviewRecord>,
  now: number,
): number {
  return words.filter(hasId).filter((word) => isReviewDue(reviews[word.id], now)).length;
}

/** For free practice when nothing is due: the least known words first. */
export function selectPracticeWords(
  words: VocabularyWordRecord[],
  reviews: Record<number, VocabularyReviewRecord>,
  limit: number,
  random: () => number = Math.random,
): WithId[] {
  return words
    .filter(hasId)
    .map((word) => ({ word, order: (reviews[word.id]?.box ?? 0) + random() }))
    .sort((a, b) => a.order - b.order)
    .slice(0, limit)
    .map(({ word }) => word);
}

/** When the next scheduled review starts, or null when nothing is scheduled. */
export function getNextDueAt(
  words: VocabularyWordRecord[],
  reviews: Record<number, VocabularyReviewRecord>,
): number | null {
  const dueTimes = words
    .filter(hasId)
    .map((word) => reviews[word.id]?.due_at)
    .filter((dueAt): dueAt is number => typeof dueAt === 'number');
  return dueTimes.length ? Math.min(...dueTimes) : null;
}

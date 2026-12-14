import { describe, it, expect } from 'vitest';
import {
  LEITNER_MAX_BOX,
  countDueWords,
  scheduleReview,
  selectDueWords,
} from '../../../app/services/dictionary/leitner';
import { buildMatchRounds } from '../../../app/services/dictionary/matchGame';
import {
  buildPracticeDecks,
  cleanPracticeWord,
  isPracticeWord,
} from '../../../app/services/dictionary/practiceDecks';
import type {
  PracticeEntry,
  VocabularyReviewRecord,
  VocabularyWordRecord,
} from '../../../app/types';

function makeWord(
  overrides: Partial<VocabularyWordRecord> & { id: number; word: string },
): VocabularyWordRecord {
  return {
    book_id: null,
    book_title: null,
    lemma: null,
    part_of_speech: null,
    phonetic: null,
    translation: `translation of ${overrides.word}`,
    contextual_definition: '',
    general_definition: null,
    synonyms_json: null,
    example_sentence: null,
    context_sentence: null,
    created_at: 1,
    ...overrides,
  };
}

const NOW = new Date(2026, 11, 11, 20, 0, 0).getTime();

describe('scheduleReview', () => {
  it('moves a correct word one box up and makes it due at the start of a later day', () => {
    const review = scheduleReview(undefined, 1, true, NOW);
    expect(review.box).toBe(1);
    expect(review.due_at).toBe(new Date(2026, 11, 12, 0, 0, 0).getTime());
    expect(review.correct_count).toBe(1);
  });

  it('sends a wrong word back to the first box, due at once', () => {
    const previous: VocabularyReviewRecord = {
      word_id: 1,
      box: 3,
      due_at: NOW,
      last_reviewed_at: null,
      correct_count: 3,
      wrong_count: 0,
    };
    const review = scheduleReview(previous, 1, false, NOW);
    expect(review.box).toBe(0);
    expect(review.due_at).toBe(NOW);
    expect(review.wrong_count).toBe(1);
  });

  it('does not go past the last box', () => {
    const previous = scheduleReview(undefined, 1, true, NOW);
    const top = { ...previous, box: LEITNER_MAX_BOX };
    expect(scheduleReview(top, 1, true, NOW).box).toBe(LEITNER_MAX_BOX);
  });
});

describe('selectDueWords', () => {
  it('puts reviewed words first and new words added most often next', () => {
    const words = [
      makeWord({ id: 1, word: 'a' }),
      makeWord({ id: 2, word: 'b', repeat_count: 3 }),
      makeWord({ id: 3, word: 'c' }),
      makeWord({ id: 4, word: 'd' }),
    ];
    const reviews: Record<number, VocabularyReviewRecord> = {
      3: {
        word_id: 3,
        box: 1,
        due_at: NOW - 1,
        last_reviewed_at: null,
        correct_count: 1,
        wrong_count: 0,
      },
      4: {
        word_id: 4,
        box: 2,
        due_at: NOW + 1,
        last_reviewed_at: null,
        correct_count: 2,
        wrong_count: 0,
      },
    };
    expect(selectDueWords(words, reviews, NOW, 10).map((w) => w.id)).toEqual([3, 2, 1]);
    expect(countDueWords(words, reviews, NOW)).toBe(3);
  });
});

describe('isPracticeWord', () => {
  it('accepts single words and rejects phrases, sentences and junk', () => {
    const check = (word: string, translation = 'слово'): boolean =>
      isPracticeWord(word, translation);
    expect(check('serendipity')).toBe(true);
    expect(check("don't")).toBe(true);
    expect(check('well-known')).toBe(true);
    expect(check('turns,')).toBe(true);
    expect(check('Focused context is always')).toBe(false);
    expect(check('a')).toBe(false);
    expect(check('«')).toBe(false);
    expect(check('castle', '«')).toBe(false);
    expect(check('castle', 'Доун Гріффітс розпочала життя як математик')).toBe(false);
    // Left untranslated, so there is nothing to learn from the pair.
    expect(check('Claude', 'Claude')).toBe(false);
  });

  it('strips punctuation caught by the selection', () => {
    expect(cleanPracticeWord(' «turns,» ')).toBe('turns');
  });
});

describe('buildPracticeDecks', () => {
  const summary = (words: VocabularyWordRecord[]): Record<string, string[]> =>
    Object.fromEntries(
      buildPracticeDecks(words).map((deck) => [deck.key, deck.entries.map((e) => e.word)]),
    );

  it('keeps words of different languages apart', () => {
    const decks = summary([
      makeWord({
        id: 1,
        word: 'river',
        translation: 'річка',
        source_lang: 'en',
        target_lang: 'uk',
      }),
      makeWord({ id: 2, word: 'Haus', translation: 'дім', source_lang: 'de', target_lang: 'uk' }),
      makeWord({
        id: 3,
        word: 'stone',
        translation: 'камінь',
        source_lang: 'en-US',
        target_lang: 'uk',
      }),
      makeWord({ id: 4, word: 'stone age', translation: 'кам’яна доба', source_lang: 'en' }),
      makeWord({
        id: 5,
        word: 'cloud',
        translation: 'chmura',
        source_lang: 'en',
        target_lang: 'pl',
      }),
    ]);
    expect(decks).toEqual({ 'en>uk': ['river', 'stone'], 'de>uk': ['Haus'], 'en>pl': ['cloud'] });
  });

  it('guesses the language of words saved without one from the whole book', () => {
    const german = { book_id: 'de-book' };
    const decks = summary([
      makeWord({ id: 1, word: 'Haus', translation: 'дім', ...german }),
      makeWord({ id: 2, word: 'schön', translation: 'гарний', ...german }),
      makeWord({ id: 3, word: 'Tür', translation: 'двері', ...german }),
      makeWord({ id: 4, word: 'river', translation: 'річка', book_id: 'en-book' }),
      makeWord({ id: 5, word: '猫', translation: 'кіт', book_id: 'en-book' }),
    ]);
    expect(decks).toEqual({ 'de>uk': ['Haus', 'schön', 'Tür'], 'en>uk': ['river'] });
  });

  it('corrects a single misdetected word by the other words of the book', () => {
    const words = ['river', 'stone', 'brave', 'quiet', 'rat'].map((word, index) =>
      makeWord({
        id: index + 1,
        word,
        translation: `переклад ${index}`,
        book_id: 'en-book',
        source_lang: word === 'rat' ? 'de' : 'en',
        target_lang: 'uk',
      }),
    );
    expect(Object.keys(summary(words))).toEqual(['en>uk']);
  });

  it('puts a word saved with two target languages into both decks', () => {
    const word = makeWord({
      id: 1,
      word: 'river',
      translation: 'rzeka',
      source_lang: 'en',
      target_lang: 'pl',
    });
    const older = { ...word, translation: 'річка', target_lang: 'uk' };
    word.variants_json = JSON.stringify([older]);
    const decks = buildPracticeDecks([word]);
    expect(decks.map((deck) => [deck.key, deck.entries[0]?.translation]).sort()).toEqual([
      ['en>pl', 'rzeka'],
      ['en>uk', 'річка'],
    ]);
  });
});

describe('buildMatchRounds', () => {
  const entriesOf = (pairs: [string, string][]): PracticeEntry[] =>
    buildPracticeDecks(
      pairs.map(([word, translation], index) =>
        makeWord({ id: index + 1, word, translation, source_lang: 'en', target_lang: 'uk' }),
      ),
    )[0]!.entries;

  const entries = entriesOf([
    ['big', 'великий'],
    ['large', 'Великий'],
    ['river', 'річка'],
    ['stone', 'камінь'],
    ['brave', 'хоробрий'],
    ['quiet', 'тихий'],
    ['bright', 'яскравий'],
  ]);

  it('shows five words with the same five translations', () => {
    const rounds = buildMatchRounds(entries, entries);
    expect(rounds).toHaveLength(2);
    for (const round of rounds) {
      const ids = (side: PracticeEntry[]): number[] => side.map((e) => e.wordId).sort();
      expect(round.words).toHaveLength(5);
      expect(ids(round.translations)).toEqual(ids(round.words));
    }
  });

  it('never puts two words with the same translation on one board', () => {
    for (const round of buildMatchRounds(entries, entries)) {
      const texts = round.translations.map((entry) => entry.translation.toLowerCase());
      expect(new Set(texts).size).toBe(texts.length);
    }
  });

  it('tops up a short round with other words of the deck', () => {
    const rounds = buildMatchRounds(entries.slice(2, 4), entries);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]!.words).toHaveLength(5);
  });
});

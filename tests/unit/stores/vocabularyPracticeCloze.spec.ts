import { describe, it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useDictionaryStore } from '../../../app/stores/dictionaryStore';
import { useVocabularyPracticeStore } from '../../../app/stores/vocabularyPracticeStore';
import { SqliteService } from '../../../app/services/database/SqliteService';
import type { VocabularyWordRecord } from '../../../app/types';

function makeWord(
  id: number,
  word: string,
  translation: string,
  context: string | null = null,
): VocabularyWordRecord {
  return {
    id,
    book_id: null,
    book_title: null,
    word,
    lemma: null,
    part_of_speech: null,
    phonetic: null,
    translation,
    contextual_definition: translation,
    general_definition: null,
    synonyms_json: null,
    example_sentence: null,
    context_sentence: context,
    created_at: id,
    source_lang: 'en',
    target_lang: 'uk',
  };
}

const WORDS = [
  makeWord(1, 'brave', 'хоробрий', 'She was brave that night.'),
  makeWord(2, 'quiet', 'тихий', 'The house was quiet.'),
  makeWord(3, 'river', 'річка'),
  makeWord(4, 'stone', 'камінь'),
  makeWord(5, 'bright', 'яскравий'),
];

describe('vocabularyPracticeStore: gap-fill game', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    useDictionaryStore().vocabularyWords = [...WORDS];
  });

  it('asks only words with sentences and schedules them by the first pick', async () => {
    const practice = useVocabularyPracticeStore();
    await practice.loadReviews();
    practice.selectGame('cloze');
    expect(practice.canPlayCloze).toBe(true);
    expect(practice.gameDueCount).toBe(2);

    practice.startSession('due');
    expect(practice.stepCount).toBe(2);

    const answered: number[] = [];
    while (!practice.isFinished) {
      const question = practice.currentQuestion!;
      const wrong = question.options.find((option) => option.wordId !== question.entry.wordId)!;
      // The first word is answered wrong, the second one right.
      const pick = answered.length === 0 ? wrong.wordId : question.entry.wordId;
      await practice.chooseClozeOption(pick);
      // A second pick does not change the outcome.
      await practice.chooseClozeOption(question.entry.wordId);
      expect(practice.isRoundComplete).toBe(true);
      answered.push(question.entry.wordId);
      practice.nextRound();
    }

    expect(practice.summary).toMatchObject({ total: 2, correct: 1 });
    const saved = await SqliteService.getInstance().getVocabularyReviews();
    expect(saved.find((review) => review.word_id === answered[0])?.box).toBe(0);
    expect(saved.find((review) => review.word_id === answered[1])?.box).toBe(1);
  });

  it('remembers the chosen game', async () => {
    useVocabularyPracticeStore().selectGame('cloze');
    setActivePinia(createPinia());
    useDictionaryStore().vocabularyWords = [...WORDS];
    const reopened = useVocabularyPracticeStore();
    await reopened.loadReviews();
    expect(reopened.game).toBe('cloze');
  });

  it('cannot play gaps without sentences', () => {
    useDictionaryStore().vocabularyWords = WORDS.map((word) => ({
      ...word,
      context_sentence: null,
    }));
    const practice = useVocabularyPracticeStore();
    practice.selectGame('cloze');
    expect(practice.canPlay).toBe(true);
    expect(practice.canPlayCloze).toBe(false);
  });
});

describe('dictionaryStore.saveTranslatedWord', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('saves the book sentence only when it contains the word', async () => {
    const store = useDictionaryStore();
    await store.saveTranslatedWord(
      'river',
      'річка',
      null,
      null,
      null,
      'en',
      'uk',
      'The river was cold.',
    );
    await store.saveTranslatedWord('stone', 'камінь', null, null, null, 'en', 'uk', 'stone');
    const byWord = Object.fromEntries(store.vocabularyWords.map((w) => [w.word, w]));
    expect(byWord.river?.context_sentence).toBe('The river was cold.');
    expect(byWord.stone?.context_sentence).toBeNull();
  });
});

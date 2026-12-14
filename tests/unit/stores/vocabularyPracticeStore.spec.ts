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
  sourceLang = 'en',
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
    context_sentence: null,
    created_at: id,
    source_lang: sourceLang,
    target_lang: 'uk',
  };
}

const ENGLISH = [
  makeWord(1, 'brave', 'хоробрий'),
  makeWord(2, 'quiet', 'тихий'),
  makeWord(3, 'river', 'річка'),
  makeWord(4, 'stone', 'камінь'),
  makeWord(5, 'bright', 'яскравий'),
  makeWord(6, 'For work that spans many turns,', 'Для роботи, що охоплює багато обертів,'),
];
const GERMAN = [makeWord(7, 'Haus', 'дім', 'de'), makeWord(8, 'Baum', 'дерево', 'de')];

describe('vocabularyPracticeStore', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    useDictionaryStore().vocabularyWords = [...ENGLISH, ...GERMAN];
  });

  it('plays a round of one language and schedules every word by its first outcome', async () => {
    const practice = useVocabularyPracticeStore();
    await practice.loadReviews();
    expect(practice.activeDeck?.sourceLang).toBe('en');
    expect(practice.dueCount).toBe(5);

    practice.startSession('due');
    expect(practice.rounds).toHaveLength(1);
    const ids = practice.currentRound!.words.map((entry) => entry.wordId);
    expect([...ids].sort()).toEqual([1, 2, 3, 4, 5]);

    await practice.selectWord(1);
    await practice.selectTranslation(2);
    expect(practice.mismatch).toEqual({ wordId: 1, translationId: 2 });
    expect(practice.matchedIds).toEqual([]);

    for (const id of ids) {
      // The translation may be picked first.
      await practice.selectTranslation(id);
      await practice.selectWord(id);
    }
    expect(practice.mismatch).toBeNull();
    expect(practice.isRoundComplete).toBe(true);
    practice.nextRound();
    expect(practice.isFinished).toBe(true);

    expect(practice.summary).toMatchObject({ total: 5, correct: 4 });
    expect(practice.summary.mistakes.map((entry) => entry.word)).toEqual(['brave']);

    const saved = await SqliteService.getInstance().getVocabularyReviews();
    expect(saved).toHaveLength(5);
    expect(saved.find((review) => review.word_id === 1)?.box).toBe(0);
    expect(saved.find((review) => review.word_id === 2)?.box).toBe(1);
    expect(practice.dueCount).toBe(1);
  });

  it('remembers the chosen language and asks for more words when it has too few', async () => {
    const practice = useVocabularyPracticeStore();
    practice.selectDeck('de>uk');
    expect(practice.canPlay).toBe(false);
    expect(practice.badgeCount).toBe(0);

    setActivePinia(createPinia());
    useDictionaryStore().vocabularyWords = [...ENGLISH, ...GERMAN];
    const reopened = useVocabularyPracticeStore();
    await reopened.loadReviews();
    expect(reopened.activeDeck?.sourceLang).toBe('de');
  });

  it('cancels a selection when the same tile is tapped twice', async () => {
    const practice = useVocabularyPracticeStore();
    practice.startSession('extra');
    await practice.selectWord(1);
    await practice.selectWord(1);
    expect(practice.selectedWordId).toBeNull();
  });

  it('leaves the schedule alone in free practice', async () => {
    const practice = useVocabularyPracticeStore();
    practice.startSession('extra');
    await practice.selectWord(1);
    await practice.selectTranslation(1);
    expect(practice.matchedIds).toEqual([1]);
    expect(await SqliteService.getInstance().getVocabularyReviews()).toHaveLength(0);
  });
});

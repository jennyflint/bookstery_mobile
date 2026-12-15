import { describe, it, expect } from 'vitest';
import {
  CLOZE_OPTION_COUNT,
  MAX_CONTEXT_LENGTH,
  buildClozeGap,
  buildClozeQuestions,
  cleanContextSentence,
  findWordInSentence,
  hasClozeSentence,
} from '../../../app/services/dictionary/clozeGame';
import { buildPracticeDecks } from '../../../app/services/dictionary/practiceDecks';
import type { PracticeEntry, VocabularyWordRecord } from '../../../app/types';

function makeRecord(
  id: number,
  word: string,
  translation: string,
  context: string | null = null,
): VocabularyWordRecord {
  return {
    id,
    book_id: 'book-1',
    book_title: 'Book One',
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

function makeEntry(id: number, word: string, sentences: string[] = []): PracticeEntry {
  return {
    wordId: id,
    record: makeRecord(id, word, `t${id}`),
    word,
    phonetic: null,
    translation: `t${id}`,
    translationKeys: [`t${id}`],
    sentences,
  };
}

describe('findWordInSentence', () => {
  it('finds a whole word ignoring case', () => {
    expect(findWordInSentence('brave', 'Brave hearts, they said.')).toEqual({ start: 0, end: 5 });
  });

  it('does not match a part of another word', () => {
    expect(findWordInSentence('art', 'The party started.')).toBeNull();
  });

  it('matches non-Latin letters and phrases across extra spaces', () => {
    expect(findWordInSentence('дім', 'Це мій дім.')).toEqual({ start: 7, end: 10 });
    expect(findWordInSentence('give up', 'Never give\n up now.')).not.toBeNull();
  });
});

describe('cleanContextSentence', () => {
  it('keeps a sentence that contains the word', () => {
    expect(cleanContextSentence('river', '  The river   was cold. ')).toBe('The river was cold.');
  });

  it('drops a sentence without the word or with nothing but the word', () => {
    expect(cleanContextSentence('river', 'The lake was cold.')).toBeNull();
    expect(cleanContextSentence('river', 'River.')).toBeNull();
    expect(cleanContextSentence('river', null)).toBeNull();
  });

  it('cuts a long text down to the part around the word', () => {
    const filler = 'word '.repeat(100);
    const result = cleanContextSentence('river', `${filler}the river ${filler}`)!;
    expect(result.length).toBeLessThanOrEqual(MAX_CONTEXT_LENGTH + 2);
    expect(result.startsWith('…')).toBe(true);
    expect(result.endsWith('…')).toBe(true);
    expect(findWordInSentence('river', result)).not.toBeNull();
  });
});

describe('buildClozeGap', () => {
  it('keeps the spelling of the sentence', () => {
    expect(buildClozeGap('brave', 'Brave hearts win.')).toEqual({
      before: '',
      answer: 'Brave',
      after: ' hearts win.',
    });
  });
});

describe('buildClozeQuestions', () => {
  const deck = [
    makeEntry(1, 'river', ['The river was cold.']),
    makeEntry(2, 'stone'),
    makeEntry(3, 'quiet'),
    makeEntry(4, 'bright'),
    makeEntry(5, 'brave'),
  ];

  it('makes a question with the word and distinct distractors', () => {
    const [question] = buildClozeQuestions([deck[0]!], deck, () => 0.3);
    expect(question!.gap.answer).toBe('river');
    expect(question!.options).toHaveLength(CLOZE_OPTION_COUNT);
    expect(question!.options.map((entry) => entry.wordId)).toContain(1);
    expect(new Set(question!.options.map((entry) => entry.wordId)).size).toBe(CLOZE_OPTION_COUNT);
  });

  it('skips words without a sentence or without enough distractors', () => {
    expect(buildClozeQuestions([deck[1]!], deck)).toEqual([]);
    expect(buildClozeQuestions([deck[0]!], deck.slice(0, 3))).toEqual([]);
  });
});

describe('practice deck sentences', () => {
  it('gives entries the saved book sentence that contains the word', () => {
    const [deck] = buildPracticeDecks([
      makeRecord(1, 'river', 'річка', 'The river was cold.'),
      makeRecord(2, 'stone', 'камінь', 'Unrelated sentence.'),
    ]);
    const river = deck!.entries.find((entry) => entry.word === 'river')!;
    const stone = deck!.entries.find((entry) => entry.word === 'stone')!;
    expect(river.sentences).toEqual(['The river was cold.']);
    expect(hasClozeSentence(river)).toBe(true);
    expect(stone.sentences).toEqual([]);
  });
});

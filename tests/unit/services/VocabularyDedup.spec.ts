import { describe, it, expect, beforeEach } from 'vitest';
import { SqliteService } from '../../../app/services/database/SqliteService';
import {
  getVocabularyBooks,
  getVocabularyTranslations,
} from '../../../app/services/dictionary/vocabularyMerge';
import type { VocabularyWordRecord } from '../../../app/types/ai';

const STORAGE_KEY = 'bookstery_web_vocabulary';

function word(overrides: Partial<VocabularyWordRecord> = {}): Omit<VocabularyWordRecord, 'id'> {
  const translation = overrides.translation ?? 'мужність';
  return {
    book_id: 'book-1',
    book_title: 'Book One',
    word: 'courage',
    lemma: null,
    part_of_speech: null,
    phonetic: null,
    translation,
    contextual_definition: translation,
    general_definition: null,
    synonyms_json: null,
    example_sentence: null,
    context_sentence: null,
    created_at: 1000,
    ...overrides,
  };
}

describe('vocabulary de-duplication (web storage)', () => {
  const sqlite = SqliteService.getInstance();

  beforeEach(async () => {
    localStorage.clear();
    await sqlite.init();
  });

  it('counts repeats of a word ignoring case and whitespace', async () => {
    const first = await sqlite.saveVocabularyWord(word({ word: 'take  off' }));
    const second = await sqlite.saveVocabularyWord(word({ word: ' Take Off ', created_at: 2000 }));

    const items = await sqlite.getVocabularyWords();
    expect(second).toBe(first);
    expect(items).toHaveLength(1);
    expect(items[0]!.word).toBe('take off');
    expect(items[0]!.repeat_count).toBe(2);
  });

  it('lists every book once', async () => {
    await sqlite.saveVocabularyWord(word());
    await sqlite.saveVocabularyWord(word({ book_id: 'book-2', book_title: 'Book Two' }));
    await sqlite.saveVocabularyWord(word());
    await sqlite.saveVocabularyWord(word({ book_id: null, book_title: null }));

    const [item] = await sqlite.getVocabularyWords();
    expect(item!.repeat_count).toBe(4);
    expect(getVocabularyBooks(item!).map((b) => b.title).sort()).toEqual(['Book One', 'Book Two']);
    expect(await sqlite.getVocabularyWords('book-1')).toHaveLength(1);
    expect(await sqlite.getVocabularyWords('book-2')).toHaveLength(1);
    expect(await sqlite.getVocabularyWords('book-3')).toHaveLength(0);
  });

  it('keeps distinct translations and contexts, last added first', async () => {
    await sqlite.saveVocabularyWord(word({ context_sentence: 'He had courage.' }));
    await sqlite.saveVocabularyWord(word({ translation: 'Mut', created_at: 2000 }));
    // Adds nothing new, so it only bumps the counter.
    await sqlite.saveVocabularyWord(word({ created_at: 3000 }));

    const [item] = await sqlite.getVocabularyWords();
    expect(item!.repeat_count).toBe(3);
    expect(getVocabularyTranslations(item!)).toEqual([
      { translation: 'мужність', definitions: [], contexts: ['He had courage.'] },
      { translation: 'Mut', definitions: [], contexts: [] },
    ]);
    expect(await sqlite.getVocabularyWords(undefined, 'мужн')).toHaveLength(1);
  });

  it('merges duplicates saved by earlier versions without losing data, only once', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        { id: 3, ...word({ word: 'Courage', translation: 'відвага', created_at: 3000, book_id: 'book-2', book_title: 'Book Two' }) },
        { id: 2, ...word({ word: 'wisdom', translation: 'мудрість', created_at: 2000 }) },
        { id: 1, ...word({ context_sentence: 'He had courage.', phonetic: '/ˈkʌr.ɪdʒ/' }) },
      ]),
    );

    await sqlite.mergeDuplicateVocabularyWords();
    await sqlite.mergeDuplicateVocabularyWords();

    const items = await sqlite.getVocabularyWords();
    expect(items.map((i) => i.word)).toEqual(['courage', 'wisdom']);
    const merged = items[0]!;
    expect(merged.id).toBe(1);
    expect(merged.repeat_count).toBe(2);
    expect(merged.translation).toBe('відвага');
    expect(getVocabularyBooks(merged).map((b) => b.id).sort()).toEqual(['book-1', 'book-2']);
    expect(merged.variants_json).toContain('He had courage.');
    expect(merged.variants_json).toContain('/ˈkʌr.ɪdʒ/');
  });

  it('creates one entry when the same word is saved concurrently', async () => {
    await Promise.all([sqlite.saveVocabularyWord(word()), sqlite.saveVocabularyWord(word())]);

    const items = await sqlite.getVocabularyWords();
    expect(items).toHaveLength(1);
    expect(items[0]!.repeat_count).toBe(2);
  });
});

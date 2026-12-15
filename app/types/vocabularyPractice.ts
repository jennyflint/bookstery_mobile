import type { VocabularySense, VocabularyWordRecord } from './ai';

/** Spaced-repetition state of one vocabulary word (Leitner system). */
export interface VocabularyReviewRecord {
  /** Id of the row in `vocabulary_words`. */
  word_id: number;
  /** Leitner box, from 0 (new or forgotten) to `LEITNER_MAX_BOX` (learned). */
  box: number;
  /** When the word should be reviewed next (epoch ms). */
  due_at: number;
  last_reviewed_at: number | null;
  correct_count: number;
  wrong_count: number;
}

/** One saved meaning of a word and the languages it connects. */
export interface ResolvedVocabularySense {
  record: VocabularyWordRecord;
  sense: VocabularySense;
  sourceLang: string;
  /** Null when the language of the translation is not known. */
  targetLang: string | null;
}

/** `due`: words scheduled for today, results move them between boxes. `extra`: free practice. */
export type PracticeSessionMode = 'due' | 'extra';

/** `match`: pair words with translations. `cloze`: fill the gap in a sentence from a book. */
export type PracticeGame = 'match' | 'cloze';

/** A word and its translation, cleaned up for the game. */
export interface PracticeEntry {
  wordId: number;
  record: VocabularyWordRecord;
  word: string;
  phonetic: string | null;
  translation: string;
  /** Normalized forms of every saved translation, to keep ambiguous words apart. */
  translationKeys: string[];
  /** Sentences that contain the word: from the book first, then AI examples. */
  sentences: string[];
}

/** Words of one language with translations into one language. */
export interface PracticeDeck {
  key: string;
  sourceLang: string;
  targetLang: string | null;
  entries: PracticeEntry[];
}

/** One board: the same entries in two independent orders. */
export interface MatchRound {
  words: PracticeEntry[];
  translations: PracticeEntry[];
}

/** A wrong pair: the word and the entry whose translation was picked for it. */
export interface MatchMismatch {
  wordId: number;
  translationId: number;
}

/** Where the word is in a sentence: the sentence is `before + answer + after`. */
export interface ClozeGap {
  before: string;
  /** The word as it is written in the sentence. */
  answer: string;
  after: string;
}

/** One gap-fill question: a sentence without the word and the words to choose from. */
export interface ClozeQuestion {
  entry: PracticeEntry;
  gap: ClozeGap;
  /** The word itself and distractors from the same deck, shuffled. */
  options: PracticeEntry[];
}

export interface PracticeAnswerResult {
  entry: PracticeEntry;
  correct: boolean;
}

export interface PracticeSummary {
  total: number;
  correct: number;
  /** Words matched wrong at least once. */
  mistakes: PracticeEntry[];
}

export interface MatchBoardProps {
  round: MatchRound;
  /** Ids of the matched words, in the order they were matched. */
  matchedIds: number[];
  selectedWordId: number | null;
  selectedTranslationId: number | null;
  mismatch: MatchMismatch | null;
}

export interface MatchBoardEmits {
  (e: 'select-word', wordId: number): void;
  (e: 'select-translation', wordId: number): void;
}

export interface ClozeBoardProps {
  question: ClozeQuestion;
  /** The option the user picked, or null while the question is open. */
  chosenId: number | null;
}

export interface ClozeBoardEmits {
  (e: 'choose', wordId: number): void;
}

export interface PracticeGameOption {
  game: PracticeGame;
  label: string;
  available: boolean;
}

export interface PracticeGamePickerProps {
  options: PracticeGameOption[];
  selected: PracticeGame;
}

export interface PracticeGamePickerEmits {
  (e: 'select', game: PracticeGame): void;
}

export interface PracticeLanguageOption {
  key: string;
  label: string;
  dueCount: number;
}

export interface PracticeLanguagePickerProps {
  options: PracticeLanguageOption[];
  selectedKey: string | null;
}

export interface PracticeLanguagePickerEmits {
  (e: 'select', key: string): void;
}

export interface PracticeSummaryCardProps {
  summary: PracticeSummary;
  mode: PracticeSessionMode;
}

export interface PracticeSummaryCardEmits {
  (e: 'restart'): void;
  (e: 'close'): void;
}

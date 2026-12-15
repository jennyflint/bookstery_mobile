import { defineStore } from 'pinia';
import { SqliteService } from '../services/database/SqliteService';
import {
  countDueWords,
  getNextDueAt,
  isReviewDue,
  isWordLearned,
  scheduleReview,
  selectDueWords,
  selectPracticeWords,
} from '../services/dictionary/leitner';
import {
  buildMatchRounds,
  countMatchableEntries,
  MATCH_PAIRS_PER_ROUND,
  MATCH_SESSION_SIZE,
} from '../services/dictionary/matchGame';
import { buildPracticeDecks } from '../services/dictionary/practiceDecks';
import {
  buildClozeQuestions,
  CLOZE_SESSION_SIZE,
  hasClozeSentence,
} from '../services/dictionary/clozeGame';
import { useDictionaryStore } from './dictionaryStore';
import type {
  ClozeQuestion,
  MatchMismatch,
  MatchRound,
  PracticeAnswerResult,
  PracticeDeck,
  PracticeEntry,
  PracticeGame,
  PracticeSessionMode,
  PracticeSummary,
  VocabularyReviewRecord,
  VocabularyWordRecord,
} from '../types';

/** The language deck chosen last, kept between launches. */
const DECK_STORAGE_KEY = 'bookstery_practice_deck';
/** The game chosen last, kept between launches. */
const GAME_STORAGE_KEY = 'bookstery_practice_game';

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice still applies until the app is closed.
  }
}

function readGame(): PracticeGame {
  return readStored(GAME_STORAGE_KEY) === 'cloze' ? 'cloze' : 'match';
}

function deckRecords(deck: PracticeDeck | null): VocabularyWordRecord[] {
  return deck?.entries.map((entry) => entry.record) ?? [];
}

export const useVocabularyPracticeStore = defineStore('vocabularyPractice', {
  state: () => ({
    reviews: {} as Record<number, VocabularyReviewRecord>,
    deckKey: null as string | null,
    game: 'match' as PracticeGame,
    /** Whether the stored game choice was read already. */
    gameRestored: false,
    mode: 'due' as PracticeSessionMode,
    rounds: [] as MatchRound[],
    roundIndex: 0,
    /** Words matched in the current round, in order. */
    matchedIds: [] as number[],
    selectedWordId: null as number | null,
    selectedTranslationId: null as number | null,
    mismatch: null as MatchMismatch | null,
    clozeQuestions: [] as ClozeQuestion[],
    clozeIndex: 0,
    /** The option picked for the current gap-fill question; one try per question. */
    clozeChoiceId: null as number | null,
    /** The first outcome of every word; matching it after a mistake does not change it. */
    results: [] as PracticeAnswerResult[],
    isActive: false,
    isLoading: false,
  }),

  getters: {
    /** Playable words split by language; the game only ever uses one deck. */
    decks(): PracticeDeck[] {
      return buildPracticeDecks(useDictionaryStore().vocabularyWords);
    },

    /** The chosen deck, or the largest one. */
    activeDeck(state): PracticeDeck | null {
      return this.decks.find((deck) => deck.key === state.deckKey) ?? this.decks[0] ?? null;
    },

    canPlay(): boolean {
      return countMatchableEntries(this.activeDeck?.entries ?? []) >= MATCH_PAIRS_PER_ROUND;
    },

    /** Words of the chosen deck that have a sentence to make a gap in. */
    clozeEntries(): PracticeEntry[] {
      return this.activeDeck?.entries.filter(hasClozeSentence) ?? [];
    },

    canPlayCloze(): boolean {
      return this.canPlay && this.clozeEntries.length > 0;
    },

    /** The entries the chosen game can use. */
    gameEntries(state): PracticeEntry[] {
      return state.game === 'cloze' ? this.clozeEntries : (this.activeDeck?.entries ?? []);
    },

    currentQuestion(state): ClozeQuestion | null {
      return state.game === 'cloze' ? (state.clozeQuestions[state.clozeIndex] ?? null) : null;
    },

    currentRound(state): MatchRound | null {
      return state.rounds[state.roundIndex] ?? null;
    },

    isRoundComplete(state): boolean {
      if (state.game === 'cloze') return state.clozeChoiceId !== null;
      return (
        this.currentRound !== null && state.matchedIds.length >= this.currentRound.words.length
      );
    },

    isFinished(state): boolean {
      if (!state.isActive) return false;
      return state.game === 'cloze'
        ? state.clozeIndex >= state.clozeQuestions.length
        : state.roundIndex >= state.rounds.length;
    },

    /** Steps of the session: rounds of pairs or gap-fill questions. */
    stepCount(state): number {
      return state.game === 'cloze' ? state.clozeQuestions.length : state.rounds.length;
    },

    stepIndex(state): number {
      return state.game === 'cloze' ? state.clozeIndex : state.roundIndex;
    },

    dueCountByDeck(state): Record<string, number> {
      const now = Date.now();
      return Object.fromEntries(
        this.decks.map((deck) => [deck.key, countDueWords(deckRecords(deck), state.reviews, now)]),
      );
    },

    /** Words to review in the chosen deck. */
    dueCount(): number {
      return this.activeDeck ? (this.dueCountByDeck[this.activeDeck.key] ?? 0) : 0;
    },

    /** Words to review that the chosen game can ask. */
    gameDueCount(state): number {
      if (state.game !== 'cloze') return this.dueCount;
      const records = this.clozeEntries.map((entry) => entry.record);
      return countDueWords(records, state.reviews, Date.now());
    },

    /** Shown on the dictionary page; zero when there are not enough words to start a game. */
    badgeCount(): number {
      return this.canPlay ? this.dueCount : 0;
    },

    learnedCount(state): number {
      return (
        this.activeDeck?.entries.filter((entry) => isWordLearned(state.reviews[entry.wordId]))
          .length ?? 0
      );
    },

    nextDueAt(state): number | null {
      return getNextDueAt(deckRecords(this.activeDeck), state.reviews);
    },

    summary(state): PracticeSummary {
      return {
        total: state.results.length,
        correct: state.results.filter((result) => result.correct).length,
        mistakes: state.results.filter((result) => !result.correct).map((result) => result.entry),
      };
    },
  },

  actions: {
    async loadReviews(): Promise<void> {
      this.deckKey ??= readStored(DECK_STORAGE_KEY);
      if (!this.gameRestored) {
        this.game = readGame();
        this.gameRestored = true;
      }
      const sqlite = SqliteService.getInstance();
      await sqlite.init();
      const reviews = await sqlite.getVocabularyReviews();
      this.reviews = Object.fromEntries(reviews.map((review) => [review.word_id, review]));
    },

    /** Loads the vocabulary (if needed) and the review state for the practice screen. */
    async prepare(): Promise<void> {
      this.isLoading = true;
      try {
        const dictionaryStore = useDictionaryStore();
        if (dictionaryStore.vocabularyWords.length === 0) {
          await dictionaryStore.loadVocabulary();
        }
        await this.loadReviews();
      } finally {
        this.isLoading = false;
      }
    },

    selectDeck(key: string): void {
      this.deckKey = key;
      writeStored(DECK_STORAGE_KEY, key);
    },

    selectGame(game: PracticeGame): void {
      this.game = game;
      this.gameRestored = true;
      writeStored(GAME_STORAGE_KEY, game);
    },

    startSession(mode: PracticeSessionMode): void {
      const deck = this.activeDeck;
      if (!deck) return;
      const isCloze = this.game === 'cloze';
      const pool = this.gameEntries;
      const records = pool.map((entry) => entry.record);
      const size = isCloze ? CLOZE_SESSION_SIZE : MATCH_SESSION_SIZE;
      const selected =
        mode === 'due'
          ? selectDueWords(records, this.reviews, Date.now(), size)
          : selectPracticeWords(records, this.reviews, size);
      const words = selected.flatMap(
        (record) => pool.find((entry) => entry.wordId === record.id) ?? [],
      );

      this.endSession();
      this.mode = mode;
      if (isCloze) {
        this.clozeQuestions = buildClozeQuestions(words, deck.entries);
        this.isActive = this.clozeQuestions.length > 0;
      } else {
        this.rounds = buildMatchRounds(words, deck.entries);
        this.isActive = this.rounds.length > 0;
      }
    },

    async selectWord(wordId: number): Promise<void> {
      if (this.matchedIds.includes(wordId)) return;
      this.mismatch = null;
      this.selectedWordId = this.selectedWordId === wordId ? null : wordId;
      await this.checkPair();
    },

    async selectTranslation(wordId: number): Promise<void> {
      if (this.matchedIds.includes(wordId)) return;
      this.mismatch = null;
      this.selectedTranslationId = this.selectedTranslationId === wordId ? null : wordId;
      await this.checkPair();
    },

    /** Resolves the pair once a word and a translation are both selected, in any order. */
    async checkPair(): Promise<void> {
      const wordId = this.selectedWordId;
      const translationId = this.selectedTranslationId;
      if (wordId === null || translationId === null) return;

      this.selectedWordId = null;
      this.selectedTranslationId = null;
      const correct = wordId === translationId;
      if (correct) {
        this.matchedIds.push(wordId);
      } else {
        this.mismatch = { wordId, translationId };
      }
      const entry = this.currentRound?.words.find((item) => item.wordId === wordId);
      if (entry) await this.recordResult(entry, correct);
    },

    /** Answers the current gap-fill question; only the first pick counts. */
    async chooseClozeOption(wordId: number): Promise<void> {
      const question = this.currentQuestion;
      if (!question || this.clozeChoiceId !== null) return;
      this.clozeChoiceId = wordId;
      await this.recordResult(question.entry, wordId === question.entry.wordId);
    },

    async recordResult(entry: PracticeEntry, correct: boolean): Promise<void> {
      const wordId = entry.wordId;
      if (this.results.some((result) => result.entry.wordId === wordId)) return;
      this.results.push({ entry, correct });

      // Free practice and words that only fill up a round do not change the schedule,
      // so they cannot skip planned reviews.
      const now = Date.now();
      const previous = this.reviews[wordId];
      if (this.mode !== 'due' || !isReviewDue(previous, now)) return;
      const review = scheduleReview(previous, wordId, correct, now);
      this.reviews[wordId] = review;
      try {
        await SqliteService.getInstance().saveVocabularyReview(review);
      } catch (err) {
        // The session goes on; the word is simply scheduled again from its old state next time.
        console.error('[vocabularyPractice] Failed to save review:', err);
      }
    },

    clearMismatch(): void {
      this.mismatch = null;
    },

    nextRound(): void {
      if (!this.isRoundComplete) return;
      if (this.game === 'cloze') {
        this.clozeIndex += 1;
        this.clozeChoiceId = null;
        return;
      }
      this.roundIndex += 1;
      this.matchedIds = [];
      this.mismatch = null;
    },

    endSession(): void {
      this.isActive = false;
      this.rounds = [];
      this.roundIndex = 0;
      this.matchedIds = [];
      this.selectedWordId = null;
      this.selectedTranslationId = null;
      this.mismatch = null;
      this.clozeQuestions = [];
      this.clozeIndex = 0;
      this.clozeChoiceId = null;
      this.results = [];
    },
  },
});

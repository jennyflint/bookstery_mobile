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
import { useDictionaryStore } from './dictionaryStore';
import type {
  MatchMismatch,
  MatchRound,
  PracticeAnswerResult,
  PracticeDeck,
  PracticeSessionMode,
  PracticeSummary,
  VocabularyReviewRecord,
  VocabularyWordRecord,
} from '../types';

/** The language deck chosen last, kept between launches. */
const DECK_STORAGE_KEY = 'bookstery_practice_deck';

function readDeckKey(): string | null {
  try {
    return localStorage.getItem(DECK_STORAGE_KEY);
  } catch {
    return null;
  }
}

function deckRecords(deck: PracticeDeck | null): VocabularyWordRecord[] {
  return deck?.entries.map((entry) => entry.record) ?? [];
}

export const useVocabularyPracticeStore = defineStore('vocabularyPractice', {
  state: () => ({
    reviews: {} as Record<number, VocabularyReviewRecord>,
    deckKey: null as string | null,
    mode: 'due' as PracticeSessionMode,
    rounds: [] as MatchRound[],
    roundIndex: 0,
    /** Words matched in the current round, in order. */
    matchedIds: [] as number[],
    selectedWordId: null as number | null,
    selectedTranslationId: null as number | null,
    mismatch: null as MatchMismatch | null,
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

    currentRound(state): MatchRound | null {
      return state.rounds[state.roundIndex] ?? null;
    },

    isRoundComplete(state): boolean {
      return (
        this.currentRound !== null && state.matchedIds.length >= this.currentRound.words.length
      );
    },

    isFinished(state): boolean {
      return state.isActive && state.roundIndex >= state.rounds.length;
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
      this.deckKey ??= readDeckKey();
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
      try {
        localStorage.setItem(DECK_STORAGE_KEY, key);
      } catch {
        // Storage unavailable: the choice still applies until the app is closed.
      }
    },

    startSession(mode: PracticeSessionMode): void {
      const deck = this.activeDeck;
      if (!deck) return;
      const records = deckRecords(deck);
      const selected =
        mode === 'due'
          ? selectDueWords(records, this.reviews, Date.now(), MATCH_SESSION_SIZE)
          : selectPracticeWords(records, this.reviews, MATCH_SESSION_SIZE);
      const words = selected.flatMap(
        (record) => deck.entries.find((entry) => entry.wordId === record.id) ?? [],
      );

      this.endSession();
      this.mode = mode;
      this.rounds = buildMatchRounds(words, deck.entries);
      this.isActive = this.rounds.length > 0;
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
      await this.recordResult(wordId, correct);
    },

    async recordResult(wordId: number, correct: boolean): Promise<void> {
      const entry = this.currentRound?.words.find((item) => item.wordId === wordId);
      if (!entry || this.results.some((result) => result.entry.wordId === wordId)) return;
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
      this.results = [];
    },
  },
});

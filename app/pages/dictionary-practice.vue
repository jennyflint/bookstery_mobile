<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useVocabularyPracticeStore } from '../stores/vocabularyPracticeStore';
import { MATCH_PAIRS_PER_ROUND, MATCH_SESSION_SIZE } from '../services/dictionary/matchGame';
import { useLanguageName } from '../composables/useLanguageName';
import type { PracticeLanguageOption } from '../types/vocabularyPractice';
import MatchBoard from '../components/vocabulary/MatchBoard.vue';
import PracticeLanguagePicker from '../components/vocabulary/PracticeLanguagePicker.vue';
import PracticeSummaryCard from '../components/vocabulary/PracticeSummaryCard.vue';

const { t, locale } = useI18n();
const router = useRouter();
const practice = useVocabularyPracticeStore();
const languageName = useLanguageName();

/** How long a wrong pair stays highlighted. */
const MISMATCH_HIGHLIGHT_MS = 900;

const wordCount = computed(() => practice.activeDeck?.entries.length ?? 0);
const sessionSize = computed(() => Math.min(practice.dueCount, MATCH_SESSION_SIZE));
const isPlaying = computed(() => practice.isActive && !practice.isFinished);
const isLastRound = computed(() => practice.roundIndex >= practice.rounds.length - 1);
const progressPercent = computed(() => {
  const size = practice.currentRound?.words.length ?? 0;
  if (!size) return 0;
  const done = practice.roundIndex + practice.matchedIds.length / size;
  return Math.round((done / practice.rounds.length) * 100);
});

const languageOptions = computed<PracticeLanguageOption[]>(() =>
  practice.decks.map((deck) => {
    const source = languageName(deck.sourceLang);
    // The target language is only worth naming when it tells two decks apart.
    const isAmbiguous = practice.decks.some(
      (other) => other !== deck && other.sourceLang === deck.sourceLang,
    );
    return {
      key: deck.key,
      label:
        isAmbiguous && deck.targetLang ? `${source} → ${languageName(deck.targetLang)}` : source,
      dueCount: practice.dueCountByDeck[deck.key] ?? 0,
    };
  }),
);

let mismatchTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => practice.mismatch,
  (mismatch) => {
    clearTimeout(mismatchTimer);
    if (mismatch) {
      mismatchTimer = setTimeout(() => practice.clearMismatch(), MISMATCH_HIGHLIGHT_MS);
    }
  },
);

const nextReviewDate = computed(() =>
  practice.nextDueAt === null
    ? null
    : new Date(practice.nextDueAt).toLocaleDateString(locale.value, {
        day: 'numeric',
        month: 'long',
      }),
);

onMounted(async () => {
  practice.endSession();
  await practice.prepare();
});

onBeforeUnmount(() => {
  clearTimeout(mismatchTimer);
  practice.endSession();
});

const goToDictionary = (): void => {
  router.replace('/dictionary');
};
</script>

<template>
  <div class="app-shell flex min-h-screen flex-col text-zinc-900">
    <header
      class="app-header sticky top-0 z-30 bg-white/90 px-4 py-2.5 backdrop-blur-md"
      :style="{ paddingTop: 'calc(0.625rem + env(safe-area-inset-top, 0px))' }"
    >
      <div class="mx-auto flex max-w-xl items-center gap-2">
        <button
          type="button"
          data-testid="practice-back"
          class="-ml-2 rounded-xl p-2 text-zinc-500 hover:bg-zinc-100 active:scale-95"
          :aria-label="t('practice.back')"
          :title="t('practice.back')"
          @click="goToDictionary"
        >
          <svg
            class="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M15 19l-7-7 7-7"
            />
          </svg>
        </button>
        <h1 class="flex-1 text-lg font-extrabold tracking-tight text-zinc-900">
          {{ t('practice.title') }}
        </h1>
        <span
          v-if="isPlaying"
          data-testid="practice-progress"
          class="text-xs font-bold text-zinc-500"
        >
          {{
            t('practice.progress', {
              current: practice.roundIndex + 1,
              total: practice.rounds.length,
            })
          }}
        </span>
      </div>
      <div
        v-if="isPlaying"
        class="mx-auto mt-2 h-1.5 max-w-xl overflow-hidden rounded-full bg-zinc-100"
      >
        <div
          class="h-full rounded-full bg-[#3E5725] transition-all duration-300"
          :style="{ width: `${progressPercent}%` }"
        />
      </div>
    </header>

    <main
      class="mx-auto w-full max-w-xl flex-1 px-4 pt-4"
      :style="{ paddingBottom: 'calc(6rem + env(safe-area-inset-bottom, 0px))' }"
    >
      <div
        v-if="practice.isLoading"
        class="py-20 text-center text-sm text-zinc-400"
      >
        {{ t('practice.loading') }}
      </div>

      <PracticeSummaryCard
        v-else-if="practice.isFinished"
        :summary="practice.summary"
        :mode="practice.mode"
        @restart="practice.endSession()"
        @close="goToDictionary"
      />

      <MatchBoard
        v-else-if="practice.currentRound"
        :key="practice.roundIndex"
        :round="practice.currentRound"
        :matched-ids="practice.matchedIds"
        :selected-word-id="practice.selectedWordId"
        :selected-translation-id="practice.selectedTranslationId"
        :mismatch="practice.mismatch"
        @select-word="practice.selectWord"
        @select-translation="practice.selectTranslation"
      />

      <!-- Start screen -->
      <section
        v-else
        data-testid="practice-start"
        class="space-y-4"
      >
        <PracticeLanguagePicker
          v-if="languageOptions.length > 1"
          :options="languageOptions"
          :selected-key="practice.activeDeck?.key ?? null"
          @select="practice.selectDeck"
        />

        <!-- Too few words of this language for a full board -->
        <div
          v-if="!practice.canPlay"
          data-testid="practice-not-enough"
          class="flex flex-col items-center rounded-3xl border border-dashed border-zinc-200 bg-zinc-50 px-6 py-16 text-center"
        >
          <h2 class="mb-1 text-base font-bold text-zinc-900">{{ t('practice.notEnoughTitle') }}</h2>
          <p class="max-w-sm text-sm text-zinc-500">
            {{ t('practice.notEnoughText', { min: MATCH_PAIRS_PER_ROUND, count: wordCount }) }}
          </p>
        </div>

        <template v-else>
          <div class="grid grid-cols-2 gap-3">
            <div class="app-card rounded-2xl border border-zinc-200/70 bg-white p-4">
              <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                {{ t('practice.dueToday') }}
              </p>
              <p
                data-testid="practice-due-count"
                class="mt-1 text-3xl font-extrabold text-[#3E5725]"
              >
                {{ practice.dueCount }}
              </p>
            </div>
            <div class="app-card rounded-2xl border border-zinc-200/70 bg-white p-4">
              <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                {{ t('practice.learned') }}
              </p>
              <p class="mt-1 text-3xl font-extrabold text-zinc-900">
                {{ practice.learnedCount }}
                <span class="text-sm font-semibold text-zinc-400">/ {{ wordCount }}</span>
              </p>
            </div>
          </div>

          <div
            v-if="practice.dueCount === 0"
            class="rounded-2xl bg-[#C8E695]/30 p-4 text-center"
          >
            <p class="text-sm font-bold text-[#3E5725]">{{ t('practice.allDoneTitle') }}</p>
            <p
              v-if="nextReviewDate"
              class="mt-0.5 text-xs text-zinc-600"
            >
              {{ t('practice.nextReview', { date: nextReviewDate }) }}
            </p>
          </div>

          <p class="px-1 text-xs leading-relaxed text-zinc-500">
            {{ t('practice.howItWorks') }} {{ t('practice.onlyWordsHint') }}
          </p>

          <div class="flex flex-col gap-2">
            <button
              v-if="practice.dueCount > 0"
              type="button"
              data-testid="practice-start-due"
              class="rounded-2xl bg-[#3E5725] px-4 py-3.5 text-sm font-bold text-white active:scale-[0.98]"
              @click="practice.startSession('due')"
            >
              {{ t('practice.start', { count: sessionSize }) }}
            </button>
            <button
              type="button"
              data-testid="practice-start-extra"
              class="rounded-2xl border border-zinc-200 bg-white px-4 py-3 text-sm font-semibold text-zinc-700 active:scale-[0.98]"
              @click="practice.startSession('extra')"
            >
              {{ t('practice.extraPractice') }}
              <span class="block text-[11px] font-medium text-zinc-400">{{
                t('practice.extraHint')
              }}</span>
            </button>
          </div>
        </template>
      </section>
    </main>

    <!-- Next button, kept within thumb reach -->
    <footer
      v-if="isPlaying && practice.isRoundComplete"
      class="fixed bottom-0 left-0 right-0 z-30 px-4 pt-6"
      :style="{
        paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))',
        background: 'linear-gradient(to top, var(--color-app-bg) 70%, transparent)',
      }"
    >
      <button
        type="button"
        data-testid="practice-next"
        class="mx-auto block w-full max-w-xl rounded-2xl bg-[#3E5725] px-4 py-3.5 text-sm font-bold text-white active:scale-[0.98]"
        @click="practice.nextRound()"
      >
        {{ isLastRound ? t('practice.finish') : t('practice.next') }}
      </button>
    </footer>
  </div>
</template>

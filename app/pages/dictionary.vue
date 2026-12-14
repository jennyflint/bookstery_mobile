<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import { useDictionaryStore } from '../stores/dictionaryStore';
import { useVocabularyPracticeStore } from '../stores/vocabularyPracticeStore';
import { TranslationService } from '../services/translation/TranslationService';
import {
  getVocabularyBooks,
  getVocabularyPhonetic,
  getVocabularyTranslations,
} from '../services/dictionary/vocabularyMerge';
import { useLanguageName } from '../composables/useLanguageName';
import type { VocabularyWordRecord } from '../types/ai';
import LanguageSwitcher from '../components/common/LanguageSwitcher.vue';
import AppTabBar from '../components/layout/AppTabBar.vue';

const { t } = useI18n();
const dictionaryStore = useDictionaryStore();
const practiceStore = useVocabularyPracticeStore();
const languageName = useLanguageName();
const translationService = TranslationService.getInstance();

const copyFeedbackId = ref<number | null>(null);

/** Badge colour by how many times the word was added: 1-5, 6-10, more than 10. */
const repeatBadgeClass = (count: number): string => {
  if (count > 10) return 'bg-red-100 text-red-700';
  if (count > 5) return 'bg-lime-200 text-yellow-800';
  return 'bg-green-100 text-green-800';
};

const entries = computed(() =>
  dictionaryStore.filteredVocabulary.map((word) => ({
    word,
    language: languageName(dictionaryStore.wordLanguages.get(word.id ?? -1) ?? ''),
    phonetic: getVocabularyPhonetic(word),
    translations: getVocabularyTranslations(word),
    bookTitles: getVocabularyBooks(word).flatMap((book) => (book.title ? [book.title] : [])),
  })),
);

onMounted(async () => {
  await dictionaryStore.loadAll();
  try {
    await practiceStore.loadReviews();
  } catch (err) {
    // Only the due badge depends on it; the word list stays usable.
    console.error('[dictionary] Failed to load reviews:', err);
  }
});

const handleDeleteVocabulary = async (id?: number) => {
  if (id) {
    await dictionaryStore.deleteVocabularyWord(id);
  }
};

const handleCopy = async (word: VocabularyWordRecord) => {
  const id = word.id!;
  const text = getVocabularyTranslations(word)
    .map((item) => [`${word.word} — ${item.translation}`, ...item.definitions].join('\n'))
    .join('\n');
  await translationService.copyToClipboard(text);
  copyFeedbackId.value = id;
  setTimeout(() => {
    if (copyFeedbackId.value === id) {
      copyFeedbackId.value = null;
    }
  }, 2000);
};
</script>

<template>
  <div class="app-shell flex min-h-screen flex-col justify-between pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] text-zinc-900">
    <header
      class="app-header sticky top-0 z-30 bg-white/90 px-4 py-2.5 backdrop-blur-md"
      :style="{ paddingTop: 'calc(0.625rem + env(safe-area-inset-top, 0px))' }"
    >
      <div class="mx-auto flex max-w-3xl items-center justify-between">
        <div>
          <h1 class="text-lg font-extrabold tracking-tight text-zinc-900">
            {{ t('ai.savedVocabulary') }}
          </h1>
          <p class="text-xs font-medium text-zinc-400">
            {{ dictionaryStore.filteredVocabulary.length }}
            {{ t('ai.savedVocabulary').toLowerCase() }}
          </p>
        </div>
        <div class="flex items-center gap-2">
          <NuxtLink
            v-if="dictionaryStore.vocabularyWords.length > 0"
            to="/dictionary-practice"
            data-testid="practice-link"
            class="relative flex items-center gap-1.5 rounded-xl bg-[#3E5725] px-3 py-1.5 text-xs font-bold text-white active:scale-95"
            :aria-label="
              practiceStore.badgeCount > 0
                ? `${t('practice.open')}: ${t('practice.dueBadge', { count: practiceStore.badgeCount })}`
                : t('practice.open')
            "
          >
            <svg
              class="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M13 10V3L4 14h7v7l9-11h-7z"
              />
            </svg>
            {{ t('practice.open') }}
            <span
              v-if="practiceStore.badgeCount > 0"
              data-testid="practice-due-badge"
              class="absolute -right-1.5 -top-1.5 min-w-[1.25rem] rounded-full bg-rose-500 px-1 text-center text-[10px] font-bold leading-5 text-white"
              aria-hidden="true"
            >
              {{ practiceStore.badgeCount > 99 ? '99+' : practiceStore.badgeCount }}
            </span>
          </NuxtLink>
          <LanguageSwitcher />
        </div>
      </div>

      <!-- Search & Book Filter Bar -->
      <div class="mx-auto mt-3 flex max-w-3xl flex-col items-stretch gap-2 sm:flex-row">
        <!-- Search Input -->
        <div class="relative flex-1">
          <input
            v-model="dictionaryStore.searchQuery"
            type="search"
            data-testid="vocab-search-input"
            :placeholder="t('ai.searchVocabularyPlaceholder')"
            class="focus:outline-hidden w-full rounded-xl border border-zinc-200 bg-white py-1.5 pl-8 pr-3 text-xs placeholder-zinc-400 focus:border-[#3E5725] focus:ring-1 focus:ring-[#3E5725]"
          />
          <svg
            class="absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-400"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
        </div>

        <!-- Book Filter Dropdown -->
        <select
          v-if="dictionaryStore.uniqueBooks.length > 0"
          v-model="dictionaryStore.selectedBookFilter"
          data-testid="vocab-book-filter"
          class="focus:outline-hidden rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 focus:border-[#3E5725]"
        >
          <option value="">{{ t('ai.allBooks') }}</option>
          <option
            v-for="b in dictionaryStore.uniqueBooks"
            :key="b.id"
            :value="b.id"
          >
            {{ b.title }}
          </option>
        </select>
      </div>
    </header>

    <main class="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 pb-4 pt-2 sm:p-6">
      <div class="space-y-3">
        <div
          v-if="dictionaryStore.filteredVocabulary.length > 0"
          class="space-y-3"
        >
          <div
            v-for="{ word, language, phonetic, translations, bookTitles } in entries"
            :key="word.id"
            data-testid="vocabulary-card"
            class="app-card space-y-2.5 rounded-2xl border border-zinc-200/70 bg-white p-4"
          >
            <!-- Card Header: Word, phonetic, Part of Speech, Book Tag -->
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-baseline gap-2">
                  <h3 class="text-base font-extrabold text-zinc-900">{{ word.word }}</h3>
                  <span
                    v-if="language"
                    data-testid="vocabulary-language"
                    class="text-xs font-medium text-zinc-500"
                    >[{{ language }}]</span
                  >
                  <span
                    v-if="phonetic"
                    data-testid="vocabulary-phonetic"
                    class="font-mono text-xs text-zinc-500"
                    >{{ phonetic }}</span
                  >
                  <span
                    v-if="word.part_of_speech"
                    class="rounded-md bg-teal-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-teal-800"
                  >
                    {{ word.part_of_speech }}
                  </span>
                  <span
                    data-testid="vocabulary-repeat-count"
                    class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                    :class="repeatBadgeClass(word.repeat_count || 1)"
                    :title="t('dictionary.repeatCount', { count: word.repeat_count || 1 })"
                    :aria-label="t('dictionary.repeatCount', { count: word.repeat_count || 1 })"
                  >
                    ×{{ word.repeat_count || 1 }}
                  </span>
                </div>
                <ul
                  v-if="bookTitles.length > 0"
                  class="mt-0.5 space-y-0.5"
                  :aria-label="t('dictionary.fromBooks')"
                >
                  <li
                    v-for="(title, index) in bookTitles"
                    :key="index"
                    data-testid="vocabulary-book"
                    class="truncate text-[11px] font-semibold text-[#3E5725]"
                  >
                    {{ title }}
                  </li>
                </ul>
              </div>

              <!-- Action Buttons -->
              <div class="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  class="rounded-xl p-2 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600 active:scale-95"
                  :title="t('translation.copy')"
                  @click="handleCopy(word)"
                >
                  <svg
                    v-if="copyFeedbackId !== word.id"
                    class="h-4 w-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                    />
                  </svg>
                  <svg
                    v-else
                    class="h-4 w-4 text-emerald-600"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                </button>

                <button
                  type="button"
                  class="rounded-xl p-2 text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 active:scale-95"
                  :title="t('dictionary.delete')"
                  @click="handleDeleteVocabulary(word.id)"
                >
                  <svg
                    class="h-4 w-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                    />
                  </svg>
                </button>
              </div>
            </div>

            <!-- Distinct translations, each with its definitions and context sentences -->
            <div
              v-for="item in translations"
              :key="item.translation"
              data-testid="vocabulary-translation"
              class="space-y-2.5"
            >
              <div class="space-y-1 rounded-xl border border-zinc-100 bg-zinc-50 p-3">
                <p class="text-sm font-bold leading-snug text-teal-900">
                  {{ item.translation }}
                </p>
                <p
                  v-for="definition in item.definitions"
                  :key="definition"
                  class="text-xs leading-relaxed text-zinc-700"
                >
                  {{ definition }}
                </p>
              </div>

              <div
                v-for="context in item.contexts"
                :key="context"
                class="border-l-2 border-zinc-200 pl-1 text-xs italic text-zinc-500"
              >
                "{{ context }}"
              </div>
            </div>
          </div>
        </div>

        <div
          v-else
          class="flex flex-col items-center justify-center rounded-3xl border border-dashed border-zinc-200 bg-zinc-50 px-4 py-20 text-center"
        >
          <div
            class="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#C8E695]/40 text-[#3E5725]"
          >
            <svg
              class="h-8 w-8"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.5"
                d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
              />
            </svg>
          </div>
          <h3 class="mb-1 text-base font-bold text-zinc-900">{{ t('ai.noVocabularySaved') }}</h3>
          <p class="max-w-sm text-xs text-zinc-500">{{ t('ai.noVocabularySubtitle') }}</p>
        </div>
      </div>
    </main>

    <AppTabBar />
  </div>
</template>

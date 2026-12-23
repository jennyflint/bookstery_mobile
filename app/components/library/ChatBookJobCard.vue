<script setup lang="ts">
import { computed } from 'vue';
import { useChatBookJob } from '../../composables/useChatBookJob';
import { getJobStep, isJobActive, JOB_STEPS } from '../../services/backend/chatBookJob';
import { useChatBookStore } from '../../stores/chatBookStore';
import { useLibraryStore } from '../../stores/libraryStore';
import type { ChatBookJob } from '../../types';

const props = defineProps<{ job: ChatBookJob }>();

const { t, locale } = useI18n();
const chatBookStore = useChatBookStore();
const libraryStore = useLibraryStore();
const { statusText, openResult, shareResult } = useChatBookJob();

const isActive = computed((): boolean => isJobActive(props.job));
const stepNumber = computed((): number => JOB_STEPS.indexOf(getJobStep(props.job)) + 1);
const startedAt = computed((): string =>
  new Date(props.job.createdAt).toLocaleString(locale.value, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }),
);
/** The converted book was in the library, but the user has deleted it since. */
const isResultDeleted = computed(
  (): boolean =>
    Boolean(props.job.resultBookId) &&
    !libraryStore.isLoading &&
    !libraryStore.books.some((book) => book.id === props.job.resultBookId),
);
</script>

<template>
  <li
    data-testid="conversion-card"
    class="app-card rounded-2xl border border-zinc-200 bg-white p-4"
  >
    <div class="flex items-start gap-3">
      <div class="min-w-0 flex-1">
        <h3 class="break-words text-sm font-bold text-zinc-900">{{ job.sourceTitle }}</h3>
        <p class="mt-0.5 text-xs text-zinc-500">
          {{ t(`chatBook.format.${job.outputFormat}`) }} ·
          {{ t(`chatBook.model.${job.parserMode}`) }}
        </p>
        <p class="text-xs text-zinc-500">{{ t('chatBook.page.started', { date: startedAt }) }}</p>
      </div>
      <button
        type="button"
        data-testid="conversion-remove"
        :aria-label="isActive ? t('chatBook.cancelJob') : t('chatBook.page.remove')"
        class="-mr-1 -mt-1 shrink-0 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100"
        @click="chatBookStore.cancel(job.id)"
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
            d="M6 18L18 6M6 6l12 12"
          />
        </svg>
      </button>
    </div>

    <template v-if="isActive">
      <div
        class="mt-3 flex gap-1"
        aria-hidden="true"
      >
        <span
          v-for="number in JOB_STEPS.length"
          :key="number"
          class="h-1.5 flex-1 rounded-full"
          :class="[
            number <= stepNumber ? 'bg-[#3E5725]' : 'bg-zinc-200',
            { 'animate-pulse': number === stepNumber },
          ]"
        />
      </div>
      <p
        role="status"
        class="mt-2 text-xs font-semibold text-zinc-800"
      >
        {{ t('chatBook.page.step', { current: stepNumber, total: JOB_STEPS.length }) }}:
        {{ statusText(job) }}
      </p>
    </template>

    <div
      v-else
      class="mt-3 flex items-center justify-between gap-3"
    >
      <p
        class="min-w-0 text-xs font-semibold"
        :class="job.phase === 'failed' ? 'text-rose-700' : 'text-zinc-800'"
      >
        {{ isResultDeleted ? t('chatBook.page.bookDeleted') : statusText(job) }}
      </p>
      <button
        v-if="job.resultBookId && !isResultDeleted"
        type="button"
        data-testid="conversion-open"
        class="shrink-0 rounded-xl bg-[#3E5725] px-3 py-1.5 text-xs font-bold text-white active:scale-95"
        @click="openResult(job)"
      >
        {{ t('chatBook.open') }}
      </button>
      <button
        v-else-if="job.resultFileUri"
        type="button"
        class="shrink-0 rounded-xl bg-[#3E5725] px-3 py-1.5 text-xs font-bold text-white active:scale-95"
        @click="shareResult(job)"
      >
        {{ t('chatBook.share') }}
      </button>
      <button
        v-else-if="job.retryKind && chatBookStore.isBackendAvailable"
        type="button"
        data-testid="conversion-retry"
        class="shrink-0 rounded-xl bg-[#3E5725] px-3 py-1.5 text-xs font-bold text-white active:scale-95"
        @click="chatBookStore.retry(job.id)"
      >
        {{ t('chatBook.retry') }}
      </button>
    </div>
  </li>
</template>

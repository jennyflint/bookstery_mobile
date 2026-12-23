<script setup lang="ts">
import { computed } from 'vue';
import { useChatBookJob } from '../../composables/useChatBookJob';
import { isJobActive } from '../../services/backend/chatBookJob';
import { useChatBookStore } from '../../stores/chatBookStore';
import type { ChatBookJob } from '../../types';

const props = defineProps<{
  /** Hides the jobs that are still running. */
  finishedOnly?: boolean;
}>();

const { t } = useI18n();
const chatBookStore = useChatBookStore();
const { statusText, openResult, shareResult } = useChatBookJob();

const visibleJobs = computed((): ChatBookJob[] =>
  chatBookStore.jobs.filter((job) =>
    isJobActive(job) ? !props.finishedOnly : !job.isNoticeClosed,
  ),
);

/** Stops a running job; a finished one stays on the conversions page. */
const handleClose = (job: ChatBookJob): void => {
  if (isJobActive(job)) {
    chatBookStore.cancel(job.id);
  } else {
    chatBookStore.closeNotice(job.id);
  }
};
</script>

<template>
  <ul
    v-if="visibleJobs.length > 0"
    data-testid="chat-book-jobs"
    aria-live="polite"
    class="space-y-2"
  >
    <li
      v-for="job in visibleJobs"
      :key="job.id"
      class="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white p-3.5 shadow-sm dark:border-[#C8E695]/30 dark:bg-zinc-900"
    >
      <span
        v-if="isJobActive(job)"
        class="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-[#3E5725] border-t-transparent dark:border-[#C8E695] dark:border-t-transparent"
      />
      <div class="min-w-0 flex-1">
        <p class="truncate text-xs font-bold text-gray-900 dark:text-[#C8E695]">
          {{ job.resultTitle }}
        </p>
        <p
          class="text-[11px]"
          :class="
            job.phase === 'failed'
              ? 'text-rose-700 dark:text-rose-300'
              : 'text-zinc-500 dark:text-zinc-400'
          "
        >
          {{ statusText(job) }}
        </p>
      </div>
      <button
        v-if="job.phase === 'done' && job.resultBookId"
        type="button"
        data-testid="chat-book-open"
        class="shrink-0 rounded-xl bg-[#3E5725] px-3 py-1.5 text-xs font-bold text-white transition active:scale-95 dark:bg-[#C8E695] dark:text-[#3E5725]"
        @click="openResult(job)"
      >
        {{ t('chatBook.open') }}
      </button>
      <button
        v-else-if="job.phase === 'done' && job.resultFileUri"
        type="button"
        data-testid="chat-book-share"
        class="shrink-0 rounded-xl bg-[#3E5725] px-3 py-1.5 text-xs font-bold text-white transition active:scale-95 dark:bg-[#C8E695] dark:text-[#3E5725]"
        @click="shareResult(job)"
      >
        {{ t('chatBook.share') }}
      </button>
      <button
        v-else-if="job.retryKind && chatBookStore.isBackendAvailable"
        type="button"
        data-testid="chat-book-retry"
        class="shrink-0 rounded-xl bg-[#3E5725] px-3 py-1.5 text-xs font-bold text-white transition active:scale-95 dark:bg-[#C8E695] dark:text-[#3E5725]"
        @click="() => chatBookStore.retry(job.id)"
      >
        {{ t('chatBook.retry') }}
      </button>
      <button
        type="button"
        data-testid="chat-book-dismiss"
        :aria-label="isJobActive(job) ? t('chatBook.cancelJob') : t('chatBook.dismiss')"
        class="shrink-0 rounded-lg p-1.5 text-zinc-500 hover:bg-black/5 dark:text-zinc-400 dark:hover:bg-white/5"
        @click="handleClose(job)"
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
    </li>
  </ul>
</template>

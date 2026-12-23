<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useAndroidBackButton, BACK_PRIORITY } from '../../composables/useAndroidBackButton';
import { useAuth } from '../../composables/useAuth';
import { useChatBookJob } from '../../composables/useChatBookJob';
import { isJobActive } from '../../services/backend/chatBookJob';
import { useChatBookStore } from '../../stores/chatBookStore';
import type { ChatBookJob, ChatBookOutputFormat, ChatBookParserMode } from '../../types';

const PARSER_MODES: ChatBookParserMode[] = ['spacy_llm', 'llm'];
const OUTPUT_FORMATS: ChatBookOutputFormat[] = ['epub', 'pdf', 'html'];
const RECOMMENDED_MODE: ChatBookParserMode = 'spacy_llm';
const RECOMMENDED_FORMAT: ChatBookOutputFormat = 'epub';

const { t } = useI18n();
const chatBookStore = useChatBookStore();
const { isAuthenticated, isLoading: isSigningIn, signIn } = useAuth();
const { statusText } = useChatBookJob();
const { registerBackHandler } = useAndroidBackButton();

const parserMode = ref<ChatBookParserMode>(RECOMMENDED_MODE);
const outputFormat = ref<ChatBookOutputFormat>(RECOMMENDED_FORMAT);
const hasSignInFailed = ref(false);

const book = computed(() => chatBookStore.dialogBook);
const job = computed((): ChatBookJob | null =>
  book.value ? chatBookStore.jobForBook(book.value.id) : null,
);
const isRunning = computed((): boolean => job.value !== null && isJobActive(job.value));

watch(book, () => {
  parserMode.value = job.value?.parserMode ?? RECOMMENDED_MODE;
  outputFormat.value = job.value?.outputFormat ?? RECOMMENDED_FORMAT;
  hasSignInFailed.value = false;
});

registerBackHandler(() => {
  if (!book.value) {
    return false;
  }
  chatBookStore.closeDialog();
  return true;
}, BACK_PRIORITY.DIALOG);

const submitLabel = computed((): string => {
  if (job.value?.phase === 'failed' && job.value.retryKind) {
    return t('chatBook.retry');
  }
  return job.value ? t('chatBook.startAgain') : t('chatBook.start');
});

const handleSignIn = async (): Promise<void> => {
  hasSignInFailed.value = false;
  try {
    await signIn();
  } catch {
    hasSignInFailed.value = !isAuthenticated.value;
  }
};

const handleSubmit = (): void => {
  if (!book.value) {
    return;
  }
  if (job.value?.phase === 'failed' && job.value.retryKind) {
    void chatBookStore.retry(job.value.id, parserMode.value, outputFormat.value);
    return;
  }
  void chatBookStore.start(book.value, {
    parserMode: parserMode.value,
    outputFormat: outputFormat.value,
    resultTitle: t('chatBook.resultTitle', { title: book.value.title }),
  });
};

const handleCancelJob = (): void => {
  if (job.value) {
    chatBookStore.cancel(job.value.id);
  }
  chatBookStore.closeDialog();
};
</script>

<template>
  <Teleport to="body">
    <div
      v-if="book"
      class="fixed inset-0 z-[60] flex flex-col justify-end bg-black/60 sm:items-center sm:justify-center sm:p-4"
      @click.self="chatBookStore.closeDialog"
    >
      <div
        data-testid="chat-book-modal"
        role="dialog"
        aria-modal="true"
        :aria-label="t('chatBook.title')"
        class="max-h-[90vh] w-full overflow-y-auto rounded-t-3xl border border-[#C8E695]/60 bg-[#F4ECD8] p-5 text-[#3E5725] shadow-2xl sm:max-w-md sm:rounded-3xl"
        :style="{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))' }"
      >
        <h3 class="text-lg font-bold">{{ t('chatBook.title') }}</h3>
        <p class="truncate text-xs font-semibold text-[#3E5725]/75">{{ book.title }}</p>

        <template v-if="isRunning && job">
          <div
            data-testid="chat-book-progress"
            role="status"
            class="my-5 flex items-center gap-3 rounded-2xl border border-[#C8E695]/40 bg-white/70 p-4"
          >
            <span
              class="h-6 w-6 shrink-0 animate-spin rounded-full border-2 border-[#3E5725] border-t-transparent"
            />
            <div>
              <p class="text-sm font-bold">{{ statusText(job) }}</p>
              <p class="mt-1 text-xs text-[#3E5725]/75">
                {{
                  t(
                    job.outputFormat === 'html'
                      ? 'chatBook.progressHintFile'
                      : 'chatBook.progressHint',
                  )
                }}
              </p>
            </div>
          </div>
          <div class="flex justify-end gap-3">
            <button
              type="button"
              data-testid="chat-book-cancel-job"
              class="rounded-xl px-4 py-2.5 text-xs font-bold text-rose-700 active:scale-95"
              @click="handleCancelJob"
            >
              {{ t('chatBook.cancelJob') }}
            </button>
            <button
              type="button"
              class="rounded-xl bg-[#3E5725] px-4 py-2.5 text-xs font-bold text-white active:scale-95"
              @click="chatBookStore.closeDialog"
            >
              {{ t('chatBook.hide') }}
            </button>
          </div>
        </template>

        <template v-else>
          <p
            v-if="job"
            role="status"
            class="mt-4 rounded-2xl border p-3.5 text-sm font-semibold"
            :class="
              job.phase === 'failed'
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-[#C8E695]/40 bg-white/70'
            "
          >
            {{ statusText(job) }}
          </p>
          <p
            v-else
            class="mt-3 text-sm leading-relaxed text-[#3E5725]/90"
          >
            {{ t('chatBook.description') }}
          </p>

          <fieldset class="mt-4 space-y-2">
            <legend class="mb-2 text-xs font-bold">{{ t('chatBook.model.label') }}</legend>
            <label
              v-for="mode in PARSER_MODES"
              :key="mode"
              class="flex cursor-pointer items-center gap-3 rounded-2xl border bg-white/70 px-4 py-3"
              :class="parserMode === mode ? 'border-[#3E5725]' : 'border-[#C8E695]/40'"
            >
              <input
                v-model="parserMode"
                type="radio"
                name="chat-book-model"
                :value="mode"
                :data-testid="`chat-book-model-${mode}`"
                class="h-4 w-4 shrink-0 accent-[#3E5725]"
              />
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-semibold">{{ t(`chatBook.model.${mode}`) }}</span>
                <span class="block text-xs text-[#3E5725]/75">
                  {{ t(`chatBook.model.${mode}Hint`) }}
                </span>
              </span>
              <span
                v-if="mode === RECOMMENDED_MODE"
                class="shrink-0 rounded-full bg-[#C8E695] px-2 py-0.5 text-[10px] font-bold"
              >
                {{ t('chatBook.recommended') }}
              </span>
            </label>
          </fieldset>

          <fieldset class="mt-4 space-y-2">
            <legend class="mb-2 text-xs font-bold">{{ t('chatBook.format.label') }}</legend>
            <label
              v-for="format in OUTPUT_FORMATS"
              :key="format"
              class="flex cursor-pointer items-center gap-3 rounded-2xl border bg-white/70 px-4 py-3"
              :class="outputFormat === format ? 'border-[#3E5725]' : 'border-[#C8E695]/40'"
            >
              <input
                v-model="outputFormat"
                type="radio"
                name="chat-book-format"
                :value="format"
                :data-testid="`chat-book-format-${format}`"
                class="h-4 w-4 shrink-0 accent-[#3E5725]"
              />
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-semibold">
                  {{ t(`chatBook.format.${format}`) }}
                </span>
                <span class="block text-xs text-[#3E5725]/75">
                  {{ t(`chatBook.format.${format}Hint`) }}
                </span>
              </span>
              <span
                v-if="format === RECOMMENDED_FORMAT"
                class="shrink-0 rounded-full bg-[#C8E695] px-2 py-0.5 text-[10px] font-bold"
              >
                {{ t('chatBook.recommended') }}
              </span>
            </label>
          </fieldset>

          <p
            v-if="!isAuthenticated"
            class="mt-4 text-xs font-semibold"
            :class="{ 'text-rose-700': hasSignInFailed }"
          >
            {{ hasSignInFailed ? t('chatBook.signInFailed') : t('chatBook.signInHint') }}
          </p>

          <div class="mt-5 flex justify-end gap-3">
            <button
              type="button"
              class="rounded-xl border border-[#C8E695]/40 bg-white/80 px-4 py-2.5 text-xs font-bold active:scale-95"
              @click="chatBookStore.closeDialog"
            >
              {{ t('common.close') }}
            </button>
            <button
              v-if="isAuthenticated"
              type="button"
              data-testid="chat-book-submit"
              class="rounded-xl bg-[#3E5725] px-4 py-2.5 text-xs font-bold text-white active:scale-95"
              @click="handleSubmit"
            >
              {{ submitLabel }}
            </button>
            <button
              v-else
              type="button"
              data-testid="chat-book-sign-in"
              :disabled="isSigningIn"
              class="rounded-xl bg-[#3E5725] px-4 py-2.5 text-xs font-bold text-white active:scale-95 disabled:opacity-60"
              @click="handleSignIn"
            >
              {{ t('chatBook.signIn') }}
            </button>
          </div>
        </template>
      </div>
    </div>
  </Teleport>
</template>

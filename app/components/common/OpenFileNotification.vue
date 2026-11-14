<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue';
import { useOpenFileIntent } from '../../composables/useOpenFileIntent';

const { t } = useI18n();
const { isOpening, openFileError, dismissOpenFileError } = useOpenFileIntent();

let dismissTimer: ReturnType<typeof setTimeout> | null = null;

const clearTimer = (): void => {
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
};

watch(openFileError, (error) => {
  clearTimer();
  if (error !== null) {
    dismissTimer = setTimeout(dismissOpenFileError, 6000);
  }
});

onBeforeUnmount(clearTimer);
</script>

<template>
  <Transition
    enter-active-class="transform transition ease-out duration-300"
    enter-from-class="translate-y-4 opacity-0"
    enter-to-class="translate-y-0 opacity-100"
    leave-active-class="transition ease-in duration-200"
    leave-from-class="opacity-100"
    leave-to-class="opacity-0"
  >
    <div
      v-if="isOpening || openFileError !== null"
      role="status"
      aria-live="polite"
      data-testid="open-file-notification"
      class="pointer-events-auto fixed bottom-20 left-4 right-4 z-50 mx-auto max-w-sm"
    >
      <div
        class="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white/95 p-3.5 shadow-xl backdrop-blur-md dark:border-[#C8E695]/30 dark:bg-zinc-900/95"
      >
        <svg
          v-if="isOpening"
          class="h-5 w-5 flex-shrink-0 animate-spin text-[#3E5725] dark:text-[#C8E695]"
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
        >
          <circle
            class="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            stroke-width="4"
          />
          <path
            class="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
          />
        </svg>
        <p class="min-w-0 flex-1 text-xs font-bold text-gray-900 dark:text-[#C8E695]">
          <template v-if="isOpening">{{ t('openFile.opening') }}</template>
          <template v-else-if="openFileError?.kind === 'unsupported'">
            {{ t('openFile.unsupported', { name: openFileError.fileName }) }}
          </template>
          <template v-else-if="openFileError !== null">
            {{ t('openFile.failed', { name: openFileError.fileName }) }}
          </template>
        </p>
        <button
          v-if="openFileError !== null"
          type="button"
          :aria-label="t('scanner.dismiss')"
          class="rounded-lg p-1 text-zinc-500 hover:bg-black/5 dark:text-zinc-400 dark:hover:bg-white/5"
          @click="dismissOpenFileError"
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
    </div>
  </Transition>
</template>

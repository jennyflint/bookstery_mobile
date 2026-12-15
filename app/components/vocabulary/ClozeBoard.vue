<script setup lang="ts">
import { computed } from 'vue';
import type { ClozeBoardEmits, ClozeBoardProps } from '../../types/vocabularyPractice';

const props = defineProps<ClozeBoardProps>();
const emit = defineEmits<ClozeBoardEmits>();
const { t } = useI18n();

const isAnswered = computed(() => props.chosenId !== null);
const isCorrect = computed(() => props.chosenId === props.question.entry.wordId);
const bookTitle = computed(() => props.question.entry.record.book_title);

const optionClass = (wordId: number): string => {
  if (!isAnswered.value) return 'border-zinc-200 bg-white text-zinc-800 active:scale-[0.98]';
  if (wordId === props.question.entry.wordId) {
    return 'border-emerald-300 bg-emerald-50 text-emerald-900';
  }
  if (wordId === props.chosenId) return 'border-rose-400 bg-rose-50 text-rose-900';
  return 'border-zinc-200 bg-white text-zinc-400';
};
</script>

<template>
  <div
    data-testid="cloze-board"
    class="space-y-4"
  >
    <p class="text-sm font-medium text-zinc-500">{{ t('practice.clozePrompt') }}</p>

    <figure class="app-card rounded-3xl border border-zinc-200/70 bg-white p-5">
      <blockquote
        data-testid="cloze-sentence"
        class="text-lg leading-relaxed text-zinc-900"
      >
        {{ question.gap.before
        }}<span
          v-if="isAnswered"
          data-testid="cloze-answer"
          class="rounded px-1 font-bold"
          :class="isCorrect ? 'bg-emerald-100 text-emerald-900' : 'bg-rose-100 text-rose-900'"
          >{{ question.gap.answer }}</span
        ><span
          v-else
          data-testid="cloze-gap"
          class="inline-block min-w-[4rem] border-b-2 border-[#3E5725] align-baseline"
          :aria-label="t('practice.clozeGap')"
          >&nbsp;</span
        >{{ question.gap.after }}
      </blockquote>
      <figcaption class="mt-3 flex flex-wrap items-center gap-x-2 text-xs text-zinc-500">
        <span data-testid="cloze-hint">{{
          t('practice.clozeHint', { translation: question.entry.translation })
        }}</span>
        <span
          v-if="bookTitle"
          class="truncate italic text-zinc-400"
          >· {{ bookTitle }}</span
        >
      </figcaption>
    </figure>

    <div
      role="group"
      :aria-label="t('practice.words')"
      class="grid grid-cols-2 gap-2.5"
    >
      <button
        v-for="option in question.options"
        :key="option.wordId"
        type="button"
        data-testid="cloze-option"
        :data-id="option.wordId"
        :disabled="isAnswered"
        class="flex min-h-[3.5rem] items-center justify-center rounded-2xl border-2 px-3 py-2 text-center text-sm font-bold transition-colors"
        :class="optionClass(option.wordId)"
        @click="emit('choose', option.wordId)"
      >
        <span class="break-words">{{ option.word }}</span>
      </button>
    </div>

    <p
      role="status"
      data-testid="cloze-status"
      class="min-h-[1.25rem] text-center text-sm font-semibold"
      :class="isCorrect ? 'text-emerald-700' : 'text-rose-700'"
    >
      {{
        isAnswered
          ? isCorrect
            ? t('practice.clozeCorrect')
            : t('practice.clozeWrong', { word: question.entry.word })
          : ''
      }}
    </p>
  </div>
</template>

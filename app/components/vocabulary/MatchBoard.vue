<script setup lang="ts">
import { computed } from 'vue';
import type { MatchBoardEmits, MatchBoardProps } from '../../types/vocabularyPractice';

const props = defineProps<MatchBoardProps>();
const emit = defineEmits<MatchBoardEmits>();
const { t } = useI18n();

/** Matched pairs share a number, so it stays clear which translation belongs to which word. */
const pairNumber = (id: number): number => props.matchedIds.indexOf(id) + 1;

const status = computed(() => {
  if (props.mismatch) return t('practice.wrong');
  return props.matchedIds.length === props.round.words.length ? t('practice.roundDone') : '';
});

const tileClass = (id: number, isSelected: boolean, isWrong: boolean): string => {
  if (pairNumber(id)) return 'border-emerald-200 bg-emerald-50 text-emerald-900';
  if (isWrong) return 'border-rose-400 bg-rose-50 text-rose-900';
  if (isSelected) return 'border-[#3E5725] bg-[#C8E695]/40 text-zinc-900';
  return 'border-zinc-200 bg-white text-zinc-800 active:scale-[0.98]';
};
</script>

<template>
  <div
    data-testid="match-board"
    class="space-y-4"
  >
    <p class="text-sm font-medium text-zinc-500">{{ t('practice.matchPrompt') }}</p>

    <div class="grid grid-cols-2 gap-2.5">
      <div
        role="group"
        :aria-label="t('practice.words')"
        class="grid auto-rows-fr gap-2.5"
      >
        <button
          v-for="entry in round.words"
          :key="entry.wordId"
          type="button"
          data-testid="match-word"
          :data-id="entry.wordId"
          :aria-pressed="selectedWordId === entry.wordId"
          :disabled="pairNumber(entry.wordId) > 0"
          class="relative flex min-h-[4rem] min-w-0 flex-col justify-center rounded-2xl border-2 px-3 py-2 text-left transition-colors"
          :class="
            tileClass(
              entry.wordId,
              selectedWordId === entry.wordId,
              mismatch?.wordId === entry.wordId,
            )
          "
          @click="emit('select-word', entry.wordId)"
        >
          <span class="w-full break-words pr-4 text-sm font-bold leading-snug">{{
            entry.word
          }}</span>
          <span
            v-if="entry.phonetic"
            class="w-full break-words pr-4 font-mono text-[11px] opacity-60"
            >{{ entry.phonetic }}</span
          >
          <span
            v-if="pairNumber(entry.wordId)"
            class="absolute right-2 top-1.5 text-[11px] font-bold text-emerald-700"
            >{{ pairNumber(entry.wordId) }}</span
          >
        </button>
      </div>

      <div
        role="group"
        :aria-label="t('practice.translations')"
        class="grid auto-rows-fr gap-2.5"
      >
        <button
          v-for="entry in round.translations"
          :key="entry.wordId"
          type="button"
          data-testid="match-translation"
          :data-id="entry.wordId"
          :aria-pressed="selectedTranslationId === entry.wordId"
          :disabled="pairNumber(entry.wordId) > 0"
          class="relative flex min-h-[4rem] min-w-0 items-center rounded-2xl border-2 px-3 py-2 text-left transition-colors"
          :class="
            tileClass(
              entry.wordId,
              selectedTranslationId === entry.wordId,
              mismatch?.translationId === entry.wordId,
            )
          "
          @click="emit('select-translation', entry.wordId)"
        >
          <span class="w-full break-words pr-4 text-sm font-semibold leading-snug">{{
            entry.translation
          }}</span>
          <span
            v-if="pairNumber(entry.wordId)"
            class="absolute right-2 top-1.5 text-[11px] font-bold text-emerald-700"
            >{{ pairNumber(entry.wordId) }}</span
          >
        </button>
      </div>
    </div>

    <p
      role="status"
      data-testid="match-status"
      class="min-h-[1.25rem] text-center text-sm font-semibold"
      :class="mismatch ? 'text-rose-700' : 'text-emerald-700'"
    >
      {{ status }}
    </p>
  </div>
</template>

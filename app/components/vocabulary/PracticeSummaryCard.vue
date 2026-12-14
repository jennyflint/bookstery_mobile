<script setup lang="ts">
import { computed } from 'vue';
import type {
  PracticeSummaryCardEmits,
  PracticeSummaryCardProps,
} from '../../types/vocabularyPractice';

const props = defineProps<PracticeSummaryCardProps>();
const emit = defineEmits<PracticeSummaryCardEmits>();
const { t } = useI18n();

const percent = computed(() =>
  props.summary.total ? Math.round((props.summary.correct / props.summary.total) * 100) : 0,
);
</script>

<template>
  <section
    data-testid="practice-summary"
    class="app-card space-y-5 rounded-3xl border border-zinc-200/70 bg-white p-6 text-center"
  >
    <div
      class="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-[#C8E695]/50 text-2xl font-extrabold text-[#3E5725]"
    >
      {{ percent }}%
    </div>

    <div class="space-y-1">
      <h2 class="text-lg font-extrabold text-zinc-900">{{ t('practice.summaryTitle') }}</h2>
      <p class="text-sm text-zinc-600">
        {{ t('practice.summaryScore', { correct: summary.correct, total: summary.total }) }}
      </p>
      <p
        v-if="mode === 'due'"
        class="text-xs text-zinc-400"
      >
        {{ t('practice.scheduledHint') }}
      </p>
    </div>

    <div
      v-if="summary.mistakes.length > 0"
      class="space-y-2 text-left"
    >
      <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
        {{ t('practice.mistakesTitle') }}
      </p>
      <ul class="flex flex-wrap gap-1.5">
        <li
          v-for="entry in summary.mistakes"
          :key="entry.wordId"
          class="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-800"
        >
          {{ entry.word }} — {{ entry.translation }}
        </li>
      </ul>
    </div>
    <p
      v-else
      class="text-sm font-semibold text-emerald-700"
    >
      {{ t('practice.perfect') }}
    </p>

    <div class="flex flex-col gap-2 pt-1">
      <button
        type="button"
        data-testid="practice-restart"
        class="rounded-2xl bg-[#3E5725] px-4 py-3 text-sm font-bold text-white active:scale-[0.98]"
        @click="emit('restart')"
      >
        {{ t('practice.again') }}
      </button>
      <button
        type="button"
        class="rounded-2xl px-4 py-3 text-sm font-semibold text-zinc-600 hover:bg-zinc-100"
        @click="emit('close')"
      >
        {{ t('practice.toDictionary') }}
      </button>
    </div>
  </section>
</template>

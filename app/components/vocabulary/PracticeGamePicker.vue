<script setup lang="ts">
import type {
  PracticeGamePickerEmits,
  PracticeGamePickerProps,
} from '../../types/vocabularyPractice';

defineProps<PracticeGamePickerProps>();
const emit = defineEmits<PracticeGamePickerEmits>();
const { t } = useI18n();
</script>

<template>
  <div
    data-testid="practice-games"
    role="radiogroup"
    :aria-label="t('practice.game')"
    class="grid grid-cols-2 gap-1 rounded-2xl bg-zinc-100 p-1"
  >
    <button
      v-for="option in options"
      :key="option.game"
      type="button"
      role="radio"
      data-testid="practice-game"
      :data-game="option.game"
      :aria-checked="option.game === selected"
      class="min-h-[2.75rem] rounded-xl px-3 text-sm font-semibold transition-colors active:scale-[0.98]"
      :class="[
        option.game === selected ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500',
        option.available ? '' : 'opacity-60',
      ]"
      @click="emit('select', option.game)"
    >
      {{ option.label }}
    </button>
  </div>
</template>

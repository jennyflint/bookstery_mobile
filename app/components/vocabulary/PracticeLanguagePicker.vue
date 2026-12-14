<script setup lang="ts">
import type {
  PracticeLanguagePickerEmits,
  PracticeLanguagePickerProps,
} from '../../types/vocabularyPractice';

defineProps<PracticeLanguagePickerProps>();
const emit = defineEmits<PracticeLanguagePickerEmits>();
const { t } = useI18n();
</script>

<template>
  <div
    data-testid="practice-languages"
    role="radiogroup"
    :aria-label="t('practice.language')"
    class="flex flex-wrap gap-2"
  >
    <button
      v-for="option in options"
      :key="option.key"
      type="button"
      role="radio"
      data-testid="practice-language"
      :aria-checked="option.key === selectedKey"
      class="flex min-h-[2.75rem] items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors active:scale-[0.98]"
      :class="
        option.key === selectedKey
          ? 'border-[#3E5725] bg-[#3E5725] text-white'
          : 'border-zinc-200 bg-white text-zinc-700'
      "
      @click="emit('select', option.key)"
    >
      {{ option.label }}
      <span
        v-if="option.dueCount > 0"
        class="text-xs font-bold opacity-70"
        >{{ option.dueCount }}</span
      >
    </button>
  </div>
</template>

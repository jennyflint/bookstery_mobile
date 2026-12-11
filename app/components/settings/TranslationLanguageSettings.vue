<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useTranslationStore } from '../../stores/translationStore';
import { useTranslationLanguageOptions } from '../../composables/useTranslationLanguageOptions';

const props = defineProps<{
  /** When set, edits the override for this book instead of the app-wide language. */
  bookId?: string;
}>();

const { t } = useI18n();
const translationStore = useTranslationStore();
const { options, labelFor } = useTranslationLanguageOptions();

/** An empty value means "nothing chosen": follow the settings, or the interface language. */
const selected = computed(() =>
  props.bookId
    ? (translationStore.bookLanguages[props.bookId] ?? '')
    : translationStore.chosenLanguage,
);

const emptyOptionLabel = computed(() =>
  props.bookId
    ? t('settings.translationLanguageAsApp', { language: labelFor(translationStore.appLanguage) })
    : t('settings.translationLanguageInterface', {
        language: labelFor(translationStore.interfaceLanguage),
      }),
);

const selectId = computed(() =>
  props.bookId ? 'book-translation-language' : 'app-translation-language',
);

const handleChange = async (event: Event): Promise<void> => {
  const code = (event.target as HTMLSelectElement).value;
  if (props.bookId) {
    translationStore.setBookLanguage(props.bookId, code || null);
  } else {
    await translationStore.setAppLanguage(code || null);
  }
};

onMounted(() => {
  void translationStore.init();
});
</script>

<template>
  <section class="app-card space-y-2 rounded-2xl border border-gray-200 bg-white p-4 text-gray-900">
    <label :for="selectId" class="block text-xs font-bold uppercase tracking-wider text-gray-900">
      {{ bookId ? t('settings.bookTranslationLanguage') : t('settings.translationLanguage') }}
    </label>
    <p class="text-[11px] leading-relaxed text-gray-500">
      {{
        bookId
          ? t('settings.bookTranslationLanguageDesc')
          : t('settings.translationLanguageDesc')
      }}
    </p>
    <select
      :id="selectId"
      :data-testid="`${selectId}-select`"
      :value="selected"
      class="focus:outline-hidden min-h-[44px] w-full rounded-2xl border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-900 focus:border-indigo-600"
      @change="handleChange"
    >
      <option value="">{{ emptyOptionLabel }}</option>
      <option v-for="option in options" :key="option.code" :value="option.code">
        {{ option.label }}
      </option>
    </select>
  </section>
</template>

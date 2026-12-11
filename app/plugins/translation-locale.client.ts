import { watch } from 'vue';
import { useTranslationStore } from '../stores/translationStore';

/** Keeps the default translation language in step with the interface language. */
export default defineNuxtPlugin((nuxtApp) => {
  const translationStore = useTranslationStore();

  watch(
    () => nuxtApp.$i18n.locale.value,
    (locale) => translationStore.setInterfaceLanguage(locale),
    { immediate: true },
  );
});

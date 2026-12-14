import { computed } from 'vue';
import { getTranslationLanguageName } from '../services/translation/languages';

/**
 * Names any language code in the interface language, e.g. "en" → "Англійська".
 * An empty code gives an empty name.
 */
export function useLanguageName(): (code: string) => string {
  const { locale } = useI18n();

  const displayNames = computed<Intl.DisplayNames | null>(() => {
    try {
      return new Intl.DisplayNames([locale.value], { type: 'language', fallback: 'none' });
    } catch {
      // Older WebViews: fall back to English names.
      return null;
    }
  });

  return (code) => {
    if (!code) return '';
    const name = displayNames.value?.of(code) || getTranslationLanguageName(code);
    return name.charAt(0).toLocaleUpperCase(locale.value) + name.slice(1);
  };
}

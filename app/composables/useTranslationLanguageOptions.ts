import { computed, type ComputedRef } from 'vue';
import { TRANSLATION_LANGUAGES } from '../services/translation/languages';
import type { TranslationLanguageOption } from '../types/translation';

/** All translation languages, named and sorted according to the interface locale. */
export function useTranslationLanguageOptions(): {
  options: ComputedRef<TranslationLanguageOption[]>;
  labelFor: (code: string) => string;
} {
  const { locale } = useI18n();

  const options = computed<TranslationLanguageOption[]>(() => {
    let displayNames: Intl.DisplayNames | null = null;
    try {
      displayNames = new Intl.DisplayNames([locale.value], { type: 'language', fallback: 'none' });
    } catch {
      // Older WebViews: fall back to English names.
    }

    return TRANSLATION_LANGUAGES.map(({ code, name, nativeName }) => {
      const localized = displayNames?.of(code) || name;
      const title = localized.charAt(0).toLocaleUpperCase(locale.value) + localized.slice(1);
      return {
        code,
        label: title.toLowerCase() === nativeName.toLowerCase() ? title : `${title} — ${nativeName}`,
      };
    }).sort((a, b) => a.label.localeCompare(b.label, locale.value));
  });

  const labelFor = (code: string): string =>
    options.value.find((option) => option.code === code)?.label ?? code;

  return { options, labelFor };
}

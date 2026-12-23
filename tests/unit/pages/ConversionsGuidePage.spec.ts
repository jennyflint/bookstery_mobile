import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ConversionsGuidePage from '../../../app/pages/conversions-guide.vue';
import en from '../../../i18n/locales/en.json';
import uk from '../../../i18n/locales/uk.json';

const replace = vi.fn();
vi.mock('vue-router', () => ({ useRouter: () => ({ replace }) }));

const mountPage = () =>
  mount(ConversionsGuidePage, {
    global: { stubs: { NuxtLink: { template: '<a><slot /></a>' }, LanguageSwitcher: true } },
  });
const hasText = (messages: unknown, key: string): boolean =>
  typeof key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], messages) ===
  'string';

describe('conversions guide page', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    replace.mockReset();
  });

  it('shows six steps, and every text exists in both languages', () => {
    const wrapper = mountPage();
    expect(wrapper.findAll('.steps li')).toHaveLength(6);

    // The test translator returns the key itself.
    const keys = wrapper.html().match(/chatGuide\.[\w.]+/g) ?? [];
    expect(keys.length).toBeGreaterThan(30);
    const missing = keys.filter((key) => !hasText(uk, key) || !hasText(en, key));
    expect(missing).toEqual([]);
  });

  it('goes back to the conversions page', async () => {
    await mountPage().find('[data-testid="guide-back"]').trigger('click');
    expect(replace).toHaveBeenCalledWith('/conversions');
  });
});

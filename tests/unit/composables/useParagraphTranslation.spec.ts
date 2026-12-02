import { describe, it, expect, beforeEach } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useParagraphTranslation } from '../../../app/composables/useParagraphTranslation';
import { useSettingsStore } from '../../../app/stores/useSettingsStore';

const BUTTON_SELECTOR = '[data-testid="paragraph-translate-button"]';

const Host = defineComponent({
  setup() {
    const rootRef = ref<HTMLElement | null>(null);
    useParagraphTranslation(rootRef);
    return () => h('div', { ref: rootRef, 'data-testid': 'host' }, [h('p', 'Some paragraph text here.')]);
  },
});

describe('useParagraphTranslation', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('attaches the button to the root element when enabled (for every position)', async () => {
    const store = useSettingsStore();
    store.setParagraphTranslation(true);
    const wrapper = mount(Host, { attachTo: document.body });
    await nextTick();

    expect(wrapper.find(BUTTON_SELECTOR).exists()).toBe(true);

    store.setParagraphTranslationPosition('above');
    await nextTick();
    expect(wrapper.findAll(BUTTON_SELECTOR).length).toBe(1);

    store.setParagraphTranslation(false);
    await nextTick();
    expect(wrapper.find(BUTTON_SELECTOR).exists()).toBe(false);
    wrapper.unmount();
  });

  it('mounts and unmounts cleanly while disabled', async () => {
    const wrapper = mount(Host, { attachTo: document.body });
    await nextTick();
    expect(wrapper.find(BUTTON_SELECTOR).exists()).toBe(false);
    expect(() => wrapper.unmount()).not.toThrow();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { computed, defineComponent, nextTick, ref } from 'vue';
import { useIncrementalList } from '~/composables/useIncrementalList';

const observers: Array<{ report: (isIntersecting: boolean) => void; isActive: boolean }> = [];

class FakeObserver {
  private readonly entry: (typeof observers)[number];
  constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
    this.entry = { report: (isIntersecting) => callback([{ isIntersecting }]), isActive: false };
    observers.push(this.entry);
  }
  observe(): void {
    this.entry.isActive = true;
  }
  disconnect(): void {
    this.entry.isActive = false;
  }
}

const books = ref<number[]>([]);
const List = defineComponent({
  setup: () => useIncrementalList(computed(() => books.value), 10),
  template: '<i v-for="n in visibleItems" :key="n" /><hr v-if="hasMore" ref="sentinel" />',
});

describe('useIncrementalList', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    observers.length = 0;
  });

  it('renders the next part each time its end comes near the screen', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    books.value = Array.from({ length: 25 }, (_, i) => i);
    const wrapper = mount(List);
    await nextTick();
    expect(wrapper.findAll('i')).toHaveLength(10);

    observers.at(-1)?.report(false);
    await nextTick();
    expect(wrapper.findAll('i')).toHaveLength(10);

    observers.at(-1)?.report(true);
    await nextTick();
    expect(wrapper.findAll('i')).toHaveLength(20);

    observers.at(-1)?.report(true);
    await nextTick();
    expect(wrapper.findAll('i')).toHaveLength(25);
    expect(wrapper.find('hr').exists()).toBe(false);
    expect(observers.some((observer) => observer.isActive)).toBe(false);
  });

  it('renders everything where the screen cannot be observed', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    books.value = Array.from({ length: 25 }, (_, i) => i);
    expect(mount(List).findAll('i')).toHaveLength(25);
  });
});

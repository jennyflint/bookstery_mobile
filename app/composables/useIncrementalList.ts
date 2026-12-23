import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue';

/** Books rendered at once: a few screens of the grid. */
const DEFAULT_STEP = 60;
/** Distance to the end of the list at which the next part is rendered. */
const LOAD_AHEAD = '1200px 0px';

/**
 * Renders a long list in parts while it is scrolled: hundreds of cards at once make the start of
 * the app slow. Put `sentinel` on an element after the list, shown while `hasMore` is true.
 */
export function useIncrementalList<T>(
  items: Ref<T[]> | ComputedRef<T[]>,
  step: number = DEFAULT_STEP,
) {
  const canObserve = typeof IntersectionObserver !== 'undefined';
  const limit = ref(canObserve ? step : Infinity);
  const sentinel = ref<HTMLElement | null>(null);
  const visibleItems = computed((): T[] => items.value.slice(0, limit.value));
  const hasMore = computed((): boolean => items.value.length > limit.value);

  let observer: IntersectionObserver | null = null;
  const stopObserving = (): void => {
    observer?.disconnect();
    observer = null;
  };

  // A new observer always reports the current state, so a sentinel that is still near the screen
  // after one part asks for the next one.
  watch(
    [sentinel, limit],
    ([element]) => {
      stopObserving();
      if (!element || !canObserve) return;
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) limit.value += step;
        },
        { rootMargin: LOAD_AHEAD },
      );
      observer.observe(element);
    },
    { flush: 'post' },
  );

  onBeforeUnmount(stopObserving);

  return { visibleItems, hasMore, sentinel };
}

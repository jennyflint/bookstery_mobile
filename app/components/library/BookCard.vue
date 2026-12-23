<script setup lang="ts">
import { ref, computed } from 'vue';
import type { BookRecord } from '../../types';
import { useLongPress } from '../../composables/useLongPress';

const props = defineProps<{
  book: BookRecord;
}>();

const emit = defineEmits<{
  (e: 'select', book: BookRecord): void;
  (e: 'delete', id: string): void;
  (e: 'open-menu', book: BookRecord): void;
}>();

const { t } = useI18n();

const {
  isTriggered: isLongPressed,
  onTouchStart,
  onTouchMove,
  onTouchEnd,
  onTouchCancel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onContextMenu,
} = useLongPress(() => {
  emit('open-menu', props.book);
});

const handleClick = (): void => {
  if (isLongPressed.value) {
    return;
  }
  emit('select', props.book);
};

const DEFAULT_COVER = '/img/covers/default-480.webp';
const failedSources = ref<Set<string>>(new Set());

const coverSrc = computed(() => {
  const bookId = props.book.id;

  if (typeof window !== 'undefined' && bookId) {
    const cached = localStorage.getItem(`bookstery_cover_${bookId}`);
    if (cached && !failedSources.value.has(cached)) {
      return cached;
    }
  }

  if (props.book.cover_path && !failedSources.value.has(props.book.cover_path)) {
    return props.book.cover_path;
  }

  return DEFAULT_COVER;
});

const handleImageError = () => {
  const current = coverSrc.value;
  if (current && current !== DEFAULT_COVER) {
    failedSources.value.add(current);
  }
};

const formatBadgeClass = (format: string) => {
  switch (format) {
    case 'pdf':
      return 'bg-rose-100 text-rose-700 border-rose-200';
    case 'epub':
      return 'bg-indigo-100 text-indigo-700 border-indigo-200';
    case 'fb2':
      return 'bg-emerald-100 text-emerald-700 border-emerald-200';
    case 'mobi':
      return 'bg-amber-100 text-amber-700 border-amber-200';
    case 'djvu':
      return 'bg-cyan-100 text-cyan-700 border-cyan-200';
    default:
      return 'bg-zinc-100 text-zinc-700 border-zinc-200';
  }
};
</script>

<template>
  <div
    data-testid="book-card"
    class="group relative flex cursor-pointer select-none flex-col transition-transform duration-150 active:scale-[0.97]"
    @click="handleClick"
    @touchstart.passive="onTouchStart"
    @touchmove.passive="onTouchMove"
    @touchend="onTouchEnd"
    @touchcancel="onTouchCancel"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
    @contextmenu="onContextMenu"
  >
    <!-- Book object: page edges behind the cover give it a physical book look -->
    <div class="relative mb-[2px] mr-[5px]">
      <div
        class="absolute inset-0 translate-x-[5px] translate-y-[2px] rounded-r-md border border-black/[0.06] bg-zinc-50"
      ></div>
      <div
        class="absolute inset-0 translate-x-[2.5px] translate-y-[1px] rounded-r-md border border-black/[0.05] bg-white"
      ></div>

      <div
        class="relative aspect-[2/3] w-full overflow-hidden rounded-l-[3px] rounded-r-md border border-black/15 bg-zinc-100 shadow-[0_4px_10px_-2px_rgba(0,0,0,0.25)]"
      >
        <img
          :src="coverSrc"
          :alt="props.book.title"
          class="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          draggable="false"
          @error="handleImageError"
        />

        <!-- Spine: soft shaded binding on the left edge -->
        <div
          class="pointer-events-none absolute inset-y-0 left-0 w-2.5 bg-gradient-to-r from-black/20 to-transparent"
        ></div>

        <span
          class="absolute bottom-2.5 left-3.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider shadow-sm"
          :class="formatBadgeClass(props.book.format)"
        >
          {{ props.book.format }}
        </span>

        <div
          v-if="props.book.is_pinned === 1"
          data-testid="pinned-badge"
          class="absolute left-3.5 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-[#E8BE54] text-[#3E5725] shadow-md"
          :title="t('library.pinned')"
        >
          <svg
            class="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="currentColor"
          >
            <path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z" />
          </svg>
        </div>

        <div class="absolute inset-x-0 bottom-0 h-1 bg-black/15">
          <div
            class="h-full bg-indigo-600 transition-all duration-300"
            :style="{ width: `${Math.min(Math.max(props.book.progress_percentage, 0), 100)}%` }"
          />
        </div>
      </div>
    </div>

    <div class="mt-2 px-0.5">
      <h3 class="line-clamp-2 text-sm font-semibold leading-snug text-zinc-900">
        {{ props.book.title }}
      </h3>

      <div class="mt-0.5 flex items-center justify-between gap-2">
        <p class="line-clamp-1 min-w-0 text-xs text-zinc-500">
          <span v-if="props.book.author">{{ props.book.author }} · </span>
          <span :title="t('library.progress')"
            >{{ Math.round(props.book.progress_percentage) }}%</span
          >
        </p>

        <button
          type="button"
          data-testid="delete-book-btn"
          class="-mr-1 shrink-0 rounded-full p-1.5 text-zinc-400 transition-colors active:bg-rose-50 active:text-rose-600"
          :title="t('library.deleteBook')"
          @click.stop="emit('delete', props.book.id)"
        >
          <svg
            class="h-4 w-4"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.75"
              d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
            />
          </svg>
        </button>
      </div>
    </div>
  </div>
</template>

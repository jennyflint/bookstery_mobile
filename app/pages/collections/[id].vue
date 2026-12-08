<script setup lang="ts">
import { ref, onMounted, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useLibraryStore } from '../../stores/libraryStore';
import { useCollectionStore } from '../../stores/collectionStore';
import { useAuth } from '../../composables/useAuth';
import { useBookSync } from '../../composables/useBookSync';
import { useAndroidBackButton, BACK_PRIORITY } from '../../composables/useAndroidBackButton';
import type { BookRecord, CollectionFilter } from '../../types';
import AppHeader from '../../components/layout/AppHeader.vue';
import BookGrid from '../../components/library/BookGrid.vue';
import DeviceScannerModal from '../../components/library/DeviceScannerModal.vue';
import AppTabBar from '../../components/layout/AppTabBar.vue';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const libraryStore = useLibraryStore();
const collectionStore = useCollectionStore();
const { initAuth } = useAuth();
const { initSync } = useBookSync();
const { registerBackHandler } = useAndroidBackButton();
const isScannerOpen = ref(false);

registerBackHandler(() => {
  if (isScannerOpen.value) {
    isScannerOpen.value = false;
    return true;
  }
  return false;
}, BACK_PRIORITY.OVERLAY);

const parseParamId = (param: string | string[]): CollectionFilter => {
  const raw = Array.isArray(param) ? param[0] : param;
  if (!raw || raw === 'all') {
    return 'all';
  }
  if (raw === 'uncollected') {
    return 'uncollected';
  }
  const num = Number(raw);
  if (!Number.isNaN(num) && num > 0) {
    return num;
  }
  return 'all';
};

const currentCollectionId = computed<CollectionFilter>(() => {
  return parseParamId(route.params.id);
});

const currentCollection = computed(() => {
  if (typeof currentCollectionId.value !== 'number') {
    return null;
  }
  return collectionStore.collections.find((c) => c.id === currentCollectionId.value) || null;
});

const collectionTitle = computed((): string => {
  if (currentCollectionId.value === 'uncollected') {
    return t('collections.uncollected');
  }
  if (currentCollection.value) {
    return currentCollection.value.name;
  }
  return t('collections.collectionsTitle');
});

const syncRouteCollection = async (): Promise<void> => {
  const targetId = currentCollectionId.value;
  collectionStore.setSelectedCollection(targetId);
  if (typeof targetId === 'number') {
    await collectionStore.loadCollectionBooks(targetId);
  } else if (targetId === 'uncollected') {
    await collectionStore.loadCollectionBooks('uncollected');
  }
};

onMounted(async () => {
  const booksPromise = libraryStore.loadBooks();
  const collectionsPromise = collectionStore.fetchCollections();
  await initAuth();
  await initSync();
  await Promise.all([booksPromise, collectionsPromise]);
  await syncRouteCollection();
});

watch(
  () => route.params.id,
  async () => {
    await syncRouteCollection();
  },
);

const handleSelectBook = (book: BookRecord): void => {
  libraryStore.setActiveBook(book);
  router.push(`/reader/${book.id}`);
};

const openScanner = (): void => {
  isScannerOpen.value = true;
};

const closeScanner = (): void => {
  isScannerOpen.value = false;
};

const handleImported = async (): Promise<void> => {
  await libraryStore.loadBooks();
  await syncRouteCollection();
};
</script>

<template>
  <div class="app-shell flex min-h-screen flex-col justify-between pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] text-zinc-900">
    <AppHeader />

    <main class="mx-auto w-full max-w-5xl flex-1 px-4 pb-4 pt-2 sm:p-6">
      <!-- Collection Header Breadcrumb -->
      <div class="mb-4 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <NuxtLink
            to="/"
            replace
            class="shadow-xs flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900"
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
                stroke-width="2"
                d="M15 19l-7-7 7-7"
              />
            </svg>
            <span>{{ t('collections.allBooks') }}</span>
          </NuxtLink>

          <span class="text-xs text-zinc-400">/</span>

          <h2 class="text-sm font-bold text-zinc-900">
            {{ collectionTitle }}
          </h2>
        </div>
      </div>

      <BookGrid
        :is-loading="collectionStore.isLoading"
        @select-book="handleSelectBook"
        @open-scanner="openScanner"
      />
    </main>

    <DeviceScannerModal
      :is-open="isScannerOpen"
      @close="closeScanner"
      @imported="handleImported"
    />

    <AppTabBar />
  </div>
</template>

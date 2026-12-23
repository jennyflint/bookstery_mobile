<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useLibraryStore } from '../stores/libraryStore';
import { useCollectionStore } from '../stores/collectionStore';
import { useAuthStore } from '../stores/authStore';
import { useSyncStore } from '../stores/syncStore';
import { useAuth } from '../composables/useAuth';
import { useBookSync } from '../composables/useBookSync';
import { useAndroidBackButton, BACK_PRIORITY } from '../composables/useAndroidBackButton';
import type { BookRecord } from '../types';
import AppHeader from '../components/layout/AppHeader.vue';
import BookGrid from '../components/library/BookGrid.vue';
import ChatBookJobList from '../components/library/ChatBookJobList.vue';
import DeviceScannerModal from '../components/library/DeviceScannerModal.vue';
import GoogleSignInButton from '../components/auth/GoogleSignInButton.vue';
import AppTabBar from '../components/layout/AppTabBar.vue';

definePageMeta({
  alias: ['/library'],
});

const { t } = useI18n();
const router = useRouter();
const libraryStore = useLibraryStore();
const collectionStore = useCollectionStore();
const { initAuth } = useAuth();
const { initSync } = useBookSync();
const { registerBackHandler } = useAndroidBackButton();
const authStore = useAuthStore();
const isScannerOpen = ref(false);

registerBackHandler(() => {
  if (isScannerOpen.value) {
    closeScanner();
    return true;
  }
  return false;
}, BACK_PRIORITY.ROOT_MODAL);

onMounted(async () => {
  const booksPromise = libraryStore.loadBooks();
  const collectionsPromise = collectionStore.fetchCollections();
  await initAuth();
  await initSync();
  await Promise.all([booksPromise, collectionsPromise]);
  if (authStore.isAuthenticated) {
    const syncStore = useSyncStore();
    void syncStore.triggerSync();
  }
});

const handleSelectBook = (book: BookRecord) => {
  libraryStore.setActiveBook(book);
  router.push(`/reader/${book.id}`);
};

const openScanner = () => {
  isScannerOpen.value = true;
};

const closeScanner = () => {
  isScannerOpen.value = false;
};

const handleImported = async () => {
  await libraryStore.loadBooks();
};
</script>

<template>
  <div class="app-shell flex min-h-screen flex-col justify-between pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] text-zinc-900">
    <AppHeader />

    <main class="mx-auto w-full max-w-5xl flex-1 px-4 pb-4 pt-2 sm:p-6">
      <div
        v-if="!authStore.isAuthenticated"
        class="app-card mb-4 flex flex-col justify-between gap-3 rounded-2xl border border-zinc-200 bg-white p-4 sm:flex-row sm:items-center"
      >
        <GoogleSignInButton />
        <p class="hidden max-w-sm text-xs font-medium text-zinc-400 sm:block">
          {{ t('auth.cloudSyncNotice') }}
        </p>
      </div>

      <ChatBookJobList class="mb-4" />

      <BookGrid
        :is-loading="libraryStore.isLoading"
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

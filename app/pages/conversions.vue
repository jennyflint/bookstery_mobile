<script setup lang="ts">
import { computed, onMounted } from 'vue';
import LanguageSwitcher from '../components/common/LanguageSwitcher.vue';
import AppTabBar from '../components/layout/AppTabBar.vue';
import ChatBookJobCard from '../components/library/ChatBookJobCard.vue';
import { isJobActive } from '../services/backend/chatBookJob';
import { useChatBookStore } from '../stores/chatBookStore';
import { useLibraryStore } from '../stores/libraryStore';

const { t } = useI18n();
const chatBookStore = useChatBookStore();
const libraryStore = useLibraryStore();

/** Running jobs keep the order they were started in; finished ones go newest first. */
const sections = computed(() => {
  const newestFirst = [...chatBookStore.jobs].reverse();
  return [
    { key: 'active', jobs: chatBookStore.jobs.filter(isJobActive) },
    { key: 'failed', jobs: newestFirst.filter((job) => job.phase === 'failed') },
    { key: 'done', jobs: newestFirst.filter((job) => job.phase === 'done') },
  ].filter((section) => section.jobs.length > 0);
});

onMounted(async () => {
  // The cards check that the converted books are still in the library.
  if (libraryStore.books.length === 0) {
    await libraryStore.loadBooks();
  }
});
</script>

<template>
  <div
    class="app-shell flex min-h-screen flex-col justify-between pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] text-zinc-900"
  >
    <header
      class="app-header sticky top-0 z-30 bg-white/90 px-4 py-2.5 backdrop-blur-md"
      :style="{ paddingTop: 'calc(0.625rem + env(safe-area-inset-top, 0px))' }"
    >
      <div class="mx-auto flex max-w-3xl items-center justify-between">
        <div>
          <h1 class="text-lg font-extrabold tracking-tight text-zinc-900">
            {{ t('chatBook.page.title') }}
          </h1>
          <p class="text-xs font-medium text-zinc-500">{{ t('chatBook.page.subtitle') }}</p>
        </div>
        <div class="flex items-center gap-2">
          <NuxtLink
            to="/conversions-guide"
            data-testid="open-guide"
            class="flex h-9 w-9 items-center justify-center rounded-full bg-[#3E5725] text-base font-bold text-white active:scale-95"
            :aria-label="t('chatGuide.open')"
            :title="t('chatGuide.open')"
          >
            ?
          </NuxtLink>
          <LanguageSwitcher />
        </div>
      </div>
    </header>

    <main class="mx-auto w-full max-w-3xl flex-1 space-y-6 p-4">
      <section
        v-for="section in sections"
        :key="section.key"
        :data-testid="`conversions-${section.key}`"
      >
        <h2 class="mb-2 text-sm font-bold text-zinc-900">
          {{ t(`chatBook.page.${section.key}`) }} ({{ section.jobs.length }})
        </h2>
        <ul class="space-y-2">
          <ChatBookJobCard
            v-for="job in section.jobs"
            :key="job.id"
            :job="job"
          />
        </ul>
      </section>

      <div
        v-if="sections.length === 0"
        data-testid="conversions-empty"
        class="flex flex-col items-center px-4 py-16 text-center"
      >
        <h2 class="mb-1 text-base font-bold text-zinc-900">{{ t('chatBook.page.emptyTitle') }}</h2>
        <p class="mb-6 max-w-sm text-sm text-zinc-500">{{ t('chatBook.page.emptyText') }}</p>
        <NuxtLink
          to="/"
          replace
          class="rounded-full bg-[#3E5725] px-6 py-3 text-sm font-semibold text-white active:scale-95"
        >
          {{ t('chatBook.page.toLibrary') }}
        </NuxtLink>
      </div>
    </main>

    <AppTabBar />
  </div>
</template>

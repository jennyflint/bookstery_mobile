<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useChatBookStore } from '../../stores/chatBookStore';
import type { TabBarItem } from '../../types/navigation';

const { t } = useI18n();
const route = useRoute();
const chatBookStore = useChatBookStore();

const tabs = computed((): TabBarItem[] => [
  {
    to: '/',
    labelKey: 'nav.library',
    activePrefixes: ['/library', '/collections'],
    iconPaths: [
      'M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253',
    ],
  },
  {
    to: '/dictionary',
    labelKey: 'nav.dictionary',
    iconPaths: [
      'M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129',
    ],
  },
  {
    to: '/conversions',
    labelKey: 'nav.conversions',
    badgeCount: chatBookStore.activeCount,
    iconPaths: [
      'M17 8h2a2 2 0 012 2v6a2 2 0 01-2 2h-2v4l-4-4H9a2 2 0 01-1.414-.586m0 0L11 14h4a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2v4l.586-.586z',
    ],
  },
  {
    to: '/settings',
    labelKey: 'nav.settings',
    iconPaths: [
      'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z',
      'M15 12a3 3 0 11-6 0 3 3 0 016 0z',
    ],
  },
]);

const activeTo = computed<string>(() => {
  // Route can be missing when the bar is rendered outside a router context (e.g. unit tests)
  const path: string = (route as ReturnType<typeof useRoute> | undefined)?.path ?? '';
  const match = tabs.value.find(
    (tab) =>
      (tab.to === '/' ? path === '/' : path.startsWith(tab.to)) ||
      (tab.activePrefixes ?? []).some((prefix) => path.startsWith(prefix)),
  );
  return match?.to ?? '';
});
</script>

<template>
  <nav
    class="app-nav fixed bottom-0 left-0 right-0 z-40 select-none border-t border-zinc-200/70 bg-white/95 backdrop-blur-md"
    :style="{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }"
  >
    <div class="mx-auto flex h-16 max-w-md items-stretch">
      <NuxtLink
        v-for="tab in tabs"
        :key="tab.to"
        :to="tab.to"
        replace
        class="flex flex-1 flex-col items-center justify-center gap-1 text-[11px] transition-colors"
        :class="activeTo === tab.to ? 'font-semibold text-indigo-600' : 'font-medium text-zinc-500'"
      >
        <span
          class="relative flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-200"
          :style="{
            backgroundColor:
              activeTo === tab.to
                ? 'color-mix(in srgb, var(--color-app-accent-600) 14%, transparent)'
                : 'transparent',
          }"
        >
          <svg
            class="h-[22px] w-[22px]"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              v-for="(d, index) in tab.iconPaths"
              :key="index"
              stroke-linecap="round"
              stroke-linejoin="round"
              :stroke-width="activeTo === tab.to ? 2 : 1.75"
              :d="d"
            />
          </svg>
          <span
            v-if="tab.badgeCount"
            :data-testid="`tab-badge-${tab.to.slice(1)}`"
            class="absolute right-1.5 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#3E5725] px-1 text-[10px] font-bold text-white"
          >
            {{ tab.badgeCount }}
          </span>
        </span>
        <span class="leading-none">{{ t(tab.labelKey) }}</span>
      </NuxtLink>
    </div>
  </nav>
</template>

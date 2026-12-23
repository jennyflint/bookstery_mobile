<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import ChatBookConvertModal from './components/library/ChatBookConvertModal.vue';
import OpenFileNotification from './components/common/OpenFileNotification.vue';
import ScanStatusNotification from './components/common/ScanStatusNotification.vue';
import { useAndroidBackButton } from './composables/useAndroidBackButton';
import { useAuth } from './composables/useAuth';
import { useBookSync } from './composables/useBookSync';
import { useOpenFileIntent } from './composables/useOpenFileIntent';
import { useAppThemeStore } from './stores/appThemeStore';
import { useChatBookStore } from './stores/chatBookStore';

const router = useRouter();
const appThemeStore = useAppThemeStore();
const chatBookStore = useChatBookStore();
const { initBackButtonListener } = useAndroidBackButton();
const { initAuth } = useAuth();
const { initSync } = useBookSync();
const { initOpenFileIntent } = useOpenFileIntent();

onMounted(async () => {
  appThemeStore.initTheme();
  initBackButtonListener(router);
  chatBookStore.init();
  // Open a book passed via "Open with" before slower startup work (auth, sync) finishes.
  void initOpenFileIntent(router).catch((err: unknown) => {
    console.warn('[app] Open-file intent setup failed:', err);
  });
  await initAuth();
  await initSync();
});
</script>

<template>
  <div>
    <NuxtPage />
    <ScanStatusNotification />
    <OpenFileNotification />
    <ChatBookConvertModal />
  </div>
</template>

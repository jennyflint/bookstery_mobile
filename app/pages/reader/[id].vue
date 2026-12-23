<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  onMounted,
  onUnmounted,
  onBeforeUnmount,
  onDeactivated,
} from 'vue';
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router';
import { App } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { useLibraryStore } from '../../stores/libraryStore';
import { useReaderStore } from '../../stores/readerStore';
import { useHighlightStore } from '../../stores/highlightStore';
import { useReader } from '../../composables/useReader';
import { useReadingProgress } from '../../composables/useReadingProgress';
import { useAppLifecycle } from '../../composables/useAppLifecycle';
import { useTextSelection } from '../../composables/useTextSelection';
import { loadBookBytesNative, readBookViaFilesystem } from '../../services/BookFileLoader';
import { TranslationService } from '../../services/translation/TranslationService';
import { useTranslationStore } from '../../stores/translationStore';
import { SyncQueueService } from '../../services/sync/SyncQueueService';
import { GoogleAuthService } from '../../services/auth/GoogleAuthService';
import type {
  BookRecord,
  EnginePageTapDetail,
  EngineSelectionDetail,
  TranslationResult,
} from '../../types';
import ReaderViewport from '../../components/reader/ReaderViewport.vue';
import ReaderOverlayControls from '../../components/reader/ReaderOverlayControls.vue';
import ThemeSettingsSheet from '../../components/reader/ThemeSettingsSheet.vue';
import ReaderSelectionBar from '../../components/reader/ReaderSelectionBar.vue';
import TranslationBottomSheet from '../../components/translation/TranslationBottomSheet.vue';
import HighlightNoteModal from '../../components/reader/HighlightNoteModal.vue';
import BookNotesDrawer from '../../components/reader/BookNotesDrawer.vue';
import QuoteCardModal from '../../components/export/QuoteCardModal.vue';
import ChatBookJobList from '../../components/library/ChatBookJobList.vue';
import NotesExportModal from '../../components/export/NotesExportModal.vue';
import AiAssistantSheet from '../../components/ai/AiAssistantSheet.vue';
import AiSettingsModal from '../../components/ai/AiSettingsModal.vue';
import AiChatDrawer from '../../components/ai/AiChatDrawer.vue';
import AiDictionaryModal from '../../components/ai/AiDictionaryModal.vue';
import AiKeyInstructionModal from '../../components/ai/AiKeyInstructionModal.vue';
import TtsPlayerBar from '../../components/reader/TtsPlayerBar.vue';
import { useAiStore } from '../../stores/aiStore';
import { useTtsStore } from '../../stores/ttsStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useAiReader } from '../../composables/useAiReader';
import { useVolumePageTurn } from '../../composables/useVolumePageTurn';
import { useAndroidBackButton, BACK_PRIORITY } from '../../composables/useAndroidBackButton';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const libraryStore = useLibraryStore();
const readerStore = useReaderStore();
const settingsStore = useSettingsStore();
const highlightStore = useHighlightStore();
const aiStore = useAiStore();
const ttsStore = useTtsStore();
const { triggerChapterTldr, getVisibleBookText } = useAiReader();
const {
  openBook,
  nextPage,
  prevPage,
  goToLocator,
  goToHighlight,
  goToPage,
  setPaginationMode,
  applyTheme,
  applyFontSize,
  closeBook,
  activeEngine,
} = useReader();
const { trackProgress, flushProgress } = useReadingProgress();
const { enableKeepAwake, disableKeepAwake } = useAppLifecycle();
const {
  clearSelection,
  dismissSelection,
  applyEngineSelection,
  registerSelectionClearer,
  handleReaderTap,
} = useTextSelection();
const translationService = TranslationService.getInstance();
const translationStore = useTranslationStore();

watch(
  () => readerStore.currentThemeColors,
  (colors) => {
    applyTheme(colors);
  },
  { deep: true },
);

watch(
  () => readerStore.settings.fontSize,
  (newSize) => {
    void applyFontSize(newSize);
  },
);

watch(
  () => highlightStore.highlights,
  () => showHighlightsInBook(),
  { deep: true },
);

const viewportRef = ref<InstanceType<typeof ReaderViewport> | null>(null);
const isSettingsOpen = ref(false);
const isTranslationOpen = ref(false);
const activeTranslationResult = ref<TranslationResult | null>(null);
/** Book sentence of the translated selection, saved with the word for practice. */
const activeTranslationSentence = ref<string | null>(null);
const isNavigating = ref(false);
/** Title of the book that failed to load; non-null shows the error screen. */
const loadErrorTitle = ref<string | null>(null);
const { registerBackHandler } = useAndroidBackButton();

// Priority 1: Dismiss reader overlays, sheets, zoom
registerBackHandler(() => {
  if (viewportRef.value) {
    const isZoomed = viewportRef.value.scale > 1.01 || viewportRef.value.scale < 0.99;
    const isPanned =
      Math.abs(viewportRef.value.translateX) > 1 || Math.abs(viewportRef.value.translateY) > 1;
    if (isZoomed || isPanned) {
      viewportRef.value.resetZoom();
      return true;
    }
  }

  if (isSettingsOpen.value) {
    isSettingsOpen.value = false;
    return true;
  }

  if (isTranslationOpen.value) {
    handleCloseTranslation();
    return true;
  }

  return false;
}, BACK_PRIORITY.OVERLAY);

// Priority 2: Clean reader exit before navigating to root '/'
registerBackHandler(async () => {
  await handleCloseReader();
  return true;
}, BACK_PRIORITY.ROUTE);

const bookId = route.params.id as string;

let isUnmounted = false;
/** The book was closed, perhaps while it was still loading. */
const isReaderClosed = (): boolean => isUnmounted || isNavigating.value;

if (typeof onBeforeRouteLeave === 'function') {
  onBeforeRouteLeave((_to, _from, next) => {
    readerStore.clearTextSelection();
    next();
  });
}

onBeforeUnmount(() => {
  isUnmounted = true;
  readerStore.clearTextSelection();
});

onDeactivated(() => {
  readerStore.clearTextSelection();
});

watch(
  () => route.fullPath,
  (newPath, oldPath) => {
    if (newPath !== oldPath) {
      readerStore.clearTextSelection();
    }
  },
);

watch(
  () => (route.params.id as string) || readerStore.currentBook?.id,
  () => {
    readerStore.clearTextSelection();
  },
  { immediate: true },
);

watch(
  () => readerStore.currentPage,
  (newPage, oldPage) => {
    if (newPage !== oldPage) {
      readerStore.clearTextSelection();
    }
  },
);

/** Longest wait for a newer reading position from another device. */
const REMOTE_PROGRESS_TIMEOUT_MS = 2_500;

const readBookFile = async (book: BookRecord): Promise<Uint8Array | ArrayBuffer | string | null> => {
  try {
    return (
      (await loadBookBytesNative(book.file_path)) ?? (await readBookViaFilesystem(book.file_path))
    );
  } catch (readErr) {
    console.error('[Reader] Failed to read book file:', readErr);
    return null;
  }
};

/** Moves the book to its position on another device when that one is newer. */
const applyRemoteProgress = async (book: BookRecord): Promise<void> => {
  const syncQueue = SyncQueueService.getInstance();
  if (!GoogleAuthService.getInstance().isAuthenticated() || !syncQueue.getIsOnline()) return;
  try {
    const remote = await Promise.race([
      syncQueue.pullSingleBookProgress(book.id),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), REMOTE_PROGRESS_TIMEOUT_MS)),
    ]);
    if (
      remote &&
      (remote.updatedAt > book.updated_at ||
        (book.progress_percentage === 0 && remote.progressPercentage > book.progress_percentage))
    ) {
      book.locator = remote.locator;
      book.progress_percentage = remote.progressPercentage;
      book.updated_at = remote.updatedAt;
    }
  } catch {
    // The local position is good enough.
  }
};

const showHighlightsInBook = (): void => {
  activeEngine.value?.setHighlights?.(highlightStore.highlights, (hl) => {
    highlightStore.selectedHighlight = hl;
  });
};

onMounted(async () => {
  const entering = settingsStore.enterReader();
  let book = libraryStore.books.find((b) => b.id === bookId);
  if (!book) {
    await libraryStore.loadBooks();
    book = libraryStore.books.find((b) => b.id === bookId);
  }

  if (!book) {
    router.replace('/');
    return;
  }

  highlightStore.setBookContext(book.id, book.title, book.author, book.format);
  aiStore.checkInactivityCatchUp(book.last_read_at);

  const [fileData] = await Promise.all([
    readBookFile(book),
    applyRemoteProgress(book),
    highlightStore.loadHighlights(book.id),
    entering,
  ]);
  const container = viewportRef.value?.containerRef;
  if (isReaderClosed() || !container) return;

  if (fileData === null) {
    // Never open a placeholder document: its position events would overwrite the real
    // reading progress (locally and on Drive). Show an error instead.
    loadErrorTitle.value = book.title;
    return;
  }

  try {
    await openBook(container, book, fileData);
    if (isReaderClosed()) {
      closeBook();
      return;
    }
    void libraryStore.markOpened(book.id);
    showHighlightsInBook();

    const engine = activeEngine.value;
    if (engine) {
      // Callbacks are invoked lazily by the engine, so assigning them after `openBook`
      // still covers the first rendered chapter.
      engine.onCenterTap = () => {
        handleCenterTap();
      };
      engine.onPageTap = (detail: EnginePageTapDetail) => {
        handleEnginePageTap(detail);
      };
      engine.onSelectionChange = (detail: EngineSelectionDetail) => {
        applyEngineSelection(detail);
      };
      registerSelectionClearer(() => {
        activeEngine.value?.clearSelection?.();
      });
    }
  } catch (openErr) {
    console.error('[Reader] Failed to open book:', openErr);
    if (!isReaderClosed()) loadErrorTitle.value = book.title;
  }
});

onUnmounted(async () => {
  readerStore.clearTextSelection();
  const isTtsPlaying = ttsStore.isPlaying;
  if (!isTtsPlaying) {
    try {
      await ttsStore.stop();
    } catch {}
  }
  activeEngine.value?.clearTtsHighlight?.();
  await settingsStore.leaveReader(isTtsPlaying);
  readerStore.clearReflowCache();
  closeBook();
  registerSelectionClearer(null);
});

const handleCloseReader = async (): Promise<void> => {
  if (isNavigating.value) return;
  isNavigating.value = true;
  readerStore.clearTextSelection();

  try {
    const isTtsPlaying = ttsStore.isPlaying;
    if (!isTtsPlaying) {
      try {
        await ttsStore.stop();
      } catch {}
    }
    activeEngine.value?.clearTtsHighlight?.();
    await settingsStore.leaveReader(isTtsPlaying);

    // 1. Save reading progress to store, SQLite, and sync queue before navigating
    // (while a book is still opening, its engine reports the first page instead of the saved one).
    if (activeEngine.value && readerStore.currentBook && !readerStore.isRendering) {
      try {
        const location = activeEngine.value.getCurrentLocation();
        readerStore.updateLocation(location);
        trackProgress(readerStore.currentBook.id, location);
      } catch (saveErr) {
        console.warn('[Reader] Failed to read the position before exit:', saveErr);
      }
    }
    await flushProgress();

    // 2. Resource cleanup
    readerStore.clearReflowCache();
    closeBook();

    // 3. Route navigation: replace route with root '/' to prevent history stack loops
    await router.replace('/');
  } catch (err) {
    console.error('[Reader] Navigation failed during reader close:', err);
    try {
      await router.replace('/');
    } catch {}
  }
};

const handleBackButtonPress = async (): Promise<void> => {
  // Priority 1: Reset zoom & pan if page is zoomed
  if (viewportRef.value) {
    const isZoomed = viewportRef.value.scale > 1.01 || viewportRef.value.scale < 0.99;
    const isPanned =
      Math.abs(viewportRef.value.translateX) > 1 || Math.abs(viewportRef.value.translateY) > 1;
    if (isZoomed || isPanned) {
      viewportRef.value.resetZoom();
      return;
    }
  }

  // Priority 2: Dismiss active overlays, modals, and sheets
  if (isSettingsOpen.value) {
    isSettingsOpen.value = false;
    return;
  }
  if (isTranslationOpen.value) {
    handleCloseTranslation();
    return;
  }
  if (highlightStore.isNoteModalOpen) {
    highlightStore.closeNoteModal();
    return;
  }
  if (highlightStore.isQuoteCardModalOpen) {
    highlightStore.closeQuoteCardModal();
    return;
  }
  if (highlightStore.isExportModalOpen) {
    highlightStore.closeExportModal();
    return;
  }
  if (highlightStore.isNotesDrawerOpen) {
    highlightStore.closeNotesDrawer();
    return;
  }
  if (highlightStore.selectedHighlight) {
    highlightStore.selectedHighlight = null;
    return;
  }
  if (aiStore.isChatDrawerOpen) {
    aiStore.closeChat();
    return;
  }
  if (aiStore.isDictionaryModalOpen) {
    aiStore.closeDictionaryModal();
    return;
  }
  if (aiStore.isSheetOpen) {
    aiStore.closeSheet();
    return;
  }
  if (aiStore.isSettingsModalOpen) {
    aiStore.closeSettingsModal();
    return;
  }
  if (aiStore.isOnboardingModalOpen) {
    aiStore.closeOnboardingModal();
    return;
  }
  if (aiStore.showInactivityBanner) {
    aiStore.dismissInactivityBanner();
    return;
  }
  if (readerStore.selection || highlightStore.activeSelection) {
    dismissSelection();
    return;
  }

  // Priority 3: Reader Exit
  await handleCloseReader();
};

const handleCenterTap = () => {
  // Viewport / reflow taps are already routed through `handleReaderTap`; this fallback
  // still guarantees a tap never toggles the UI while a selection is shown.
  if (readerStore.selection || highlightStore.activeSelection || highlightStore.selectedHighlight) {
    handleReaderTap();
    return;
  }
  readerStore.toggleImmersiveMode();
};

/** Taps coming from engine-owned documents (EPUB iframes). */
const handleEnginePageTap = (detail: EnginePageTapDetail): void => {
  handleReaderTap(() => {
    if (detail.isCenter) {
      readerStore.toggleImmersiveMode();
    }
  });
};

const handleOpenSettings = () => {
  isSettingsOpen.value = true;
};

const handleCloseSettings = () => {
  isSettingsOpen.value = false;
};

const handleTranslate = async (text: string, sentence?: string) => {
  dismissSelection();
  const trimmed = text.trim();
  if (!trimmed) return;
  activeTranslationSentence.value = sentence?.trim() || null;
  await translationStore.init();
  const targetLang = translationStore.languageFor(bookId);

  activeTranslationResult.value = {
    sourceText: trimmed,
    translatedText: '',
    sourceLang: 'auto',
    targetLang,
    error: false,
  };
  isTranslationOpen.value = true;

  try {
    const { result, handedOff } = await translationService.translateOrHandOff(trimmed, targetLang);
    activeTranslationResult.value = handedOff
      ? {
          sourceText: trimmed,
          translatedText: t('translation.openedInGoogleTranslate'),
          sourceLang: 'auto',
          targetLang,
          error: true,
        }
      : result;
  } catch (err) {
    console.error('[Reader] Translation failed:', err);
    activeTranslationResult.value = {
      sourceText: trimmed,
      translatedText: t('translation.translationFailed'),
      sourceLang: 'auto',
      targetLang,
      error: true,
    };
  }
};

const handleCloseTranslation = () => {
  isTranslationOpen.value = false;
  activeTranslationResult.value = null;
  activeTranslationSentence.value = null;
};

/** Time for a turned page to settle before its text is read. */
const TTS_PAGE_SETTLE_MS = 150;
/** Pages without text (pictures) that reading aloud skips before it gives up. */
const MAX_SILENT_PAGES = 10;

const waitForPageToSettle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, TTS_PAGE_SETTLE_MS));

/** Reads the current page aloud; false when it has no text. */
const readPageAloud = async (): Promise<boolean> => {
  const rawText = await activeEngine.value?.getCurrentPageText?.();
  if (!rawText?.trim()) return false;

  await ttsStore.startPageTts(rawText, 0, {
    onSentenceChange: (sentence) => {
      activeEngine.value?.highlightTtsSentence?.(sentence.text, sentence.index);
    },
    onPageFinished: continueTtsOnNextPage,
  });
  return true;
};

const startTtsForCurrentPage = async (): Promise<void> => {
  if (!(await readPageAloud())) {
    await ttsStore.stop();
  }
};

/** Turns the page for reading aloud; false at the end of the book. */
const turnPageForTts = async (): Promise<boolean> => {
  const engine = activeEngine.value;
  if (!engine || engine.readsToBookEnd) return false;
  const { locator } = engine.getCurrentLocation();
  await nextPage();
  await waitForPageToSettle();
  return activeEngine.value === engine && engine.getCurrentLocation().locator !== locator;
};

const continueTtsOnNextPage = async (): Promise<void> => {
  for (let i = 0; i < MAX_SILENT_PAGES && ttsStore.isPlaying; i++) {
    if (!(await turnPageForTts())) break;
    // Paused or stopped while the page was turning.
    if (!ttsStore.isPlaying || (await readPageAloud())) return;
  }
  await ttsStore.stop();
  activeEngine.value?.clearTtsHighlight?.();
};

const handleToggleTts = async (): Promise<void> => {
  if (ttsStore.isActive) {
    if (ttsStore.isPlaying) {
      await ttsStore.pause();
    } else {
      await ttsStore.resume();
    }
  } else {
    await startTtsForCurrentPage();
  }
};

/** Turns the page; reading aloud goes on from the new one. */
const turnPageManually = async (turn: () => Promise<void>): Promise<void> => {
  const wasPlaying = ttsStore.isPlaying;
  activeEngine.value?.clearTtsHighlight?.();
  await turn();
  if (!wasPlaying) return;
  await waitForPageToSettle();
  if (ttsStore.isPlaying) await startTtsForCurrentPage();
};

const handleNextPage = async (): Promise<void> => {
  if (readerStore.isReflowMode && readerStore.currentBook?.format === 'pdf') {
    const reflowEl = document.querySelector(
      '[data-testid="pdf-reflow-view"]',
    ) as HTMLElement | null;
    if (reflowEl) {
      const { scrollTop, clientHeight, scrollHeight } = reflowEl;
      if (scrollTop + clientHeight < scrollHeight - 15) {
        reflowEl.scrollBy({ top: Math.max(100, clientHeight * 0.9), behavior: 'smooth' });
        return;
      }
    }
  }

  await turnPageManually(nextPage);
};

const handlePrevPage = async (): Promise<void> => {
  if (readerStore.isReflowMode && readerStore.currentBook?.format === 'pdf') {
    const reflowEl = document.querySelector(
      '[data-testid="pdf-reflow-view"]',
    ) as HTMLElement | null;
    if (reflowEl) {
      const { scrollTop, clientHeight } = reflowEl;
      if (scrollTop > 15) {
        reflowEl.scrollBy({ top: -Math.max(100, clientHeight * 0.9), behavior: 'smooth' });
        return;
      }
    }
  }

  await turnPageManually(prevPage);
};

const isAnyModalOpen = computed<boolean>(() => {
  return (
    isSettingsOpen.value ||
    isTranslationOpen.value ||
    highlightStore.isNoteModalOpen ||
    highlightStore.isQuoteCardModalOpen ||
    highlightStore.isExportModalOpen ||
    highlightStore.isNotesDrawerOpen ||
    Boolean(highlightStore.selectedHighlight) ||
    aiStore.isSheetOpen ||
    aiStore.isDictionaryModalOpen ||
    aiStore.isSettingsModalOpen ||
    aiStore.isOnboardingModalOpen ||
    aiStore.showInactivityBanner ||
    Boolean(readerStore.selection) ||
    Boolean(highlightStore.activeSelection)
  );
});

useVolumePageTurn({
  onNextPage: handleNextPage,
  onPrevPage: handlePrevPage,
  isReaderOpen: computed(() => !isNavigating.value && Boolean(readerStore.currentBook)),
  isAnyModalOpen,
});

const handleNavigatePage = async (page: number): Promise<void> => {
  await turnPageManually(() => goToPage(page));
};

const activePageText = ref<string>('');

const updateActivePageText = async (): Promise<string> => {
  activePageText.value = await getVisibleBookText();
  return activePageText.value;
};

watch(
  [() => readerStore.currentPage, () => readerStore.locator, () => aiStore.isChatDrawerOpen],
  async ([, , isChatOpen]) => {
    if (isChatOpen) {
      await updateActivePageText();
    }
  },
);

const handleOpenAiChat = async (): Promise<void> => {
  if (bookId) {
    await updateActivePageText();
    await aiStore.openChat(bookId);
  }
};

defineExpose({
  viewportRef,
  isNavigating,
  handleCloseReader,
  handleBackButtonPress,
});
</script>

<template>
  <div class="fixed inset-0 h-full w-full select-text overflow-hidden bg-black">
    <ReaderViewport
      ref="viewportRef"
      :active-engine="activeEngine"
      @center-tap="handleCenterTap"
      @next="handleNextPage"
      @prev="handlePrevPage"
    />

    <ReaderOverlayControls
      @back="handleCloseReader"
      @next="handleNextPage"
      @prev="handlePrevPage"
      @navigate="handleNavigatePage"
      @open-settings="handleOpenSettings"
      @open-notes="highlightStore.openNotesDrawer"
      @chapter-tldr="triggerChapterTldr"
      @open-ai-chat="handleOpenAiChat"
      @toggle-tts="handleToggleTts"
    />

    <TtsPlayerBar />

    <ChatBookJobList
      finished-only
      class="fixed left-4 right-4 top-[calc(6rem+env(safe-area-inset-top,0px))] z-40 mx-auto max-w-lg"
    />

    <div
      v-if="loadErrorTitle !== null"
      data-testid="reader-load-error"
      class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-white px-8 text-center dark:bg-zinc-900"
    >
      <p class="text-base font-bold text-zinc-900 dark:text-zinc-100">
        {{ t('reader.openFailedTitle') }}
      </p>
      <p class="text-sm text-zinc-600 dark:text-zinc-400">
        {{ t('reader.openFailedMessage', { title: loadErrorTitle }) }}
      </p>
      <button
        type="button"
        class="rounded-2xl bg-[#3E5725] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95"
        @click="handleCloseReader"
      >
        {{ t('reader.backToLibrary') }}
      </button>
    </div>

    <Transition
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="-translate-y-4 opacity-0"
      enter-to-class="translate-y-0 opacity-100"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="aiStore.showInactivityBanner"
        class="fixed left-4 right-4 top-16 z-40 mx-auto max-w-lg rounded-2xl border border-gray-200 bg-white p-3.5 shadow-xl dark:border-[#C8E695]/30 dark:bg-zinc-900"
      >
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <div
              class="flex h-8 w-8 items-center justify-center rounded-xl bg-[#C8E695] text-[#3E5725]"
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
                  d="M13 10V3L4 14h7v7l9-11h-7z"
                />
              </svg>
            </div>
            <div>
              <p class="text-xs font-bold text-gray-900 dark:text-[#C8E695]">
                {{ t('ai.inactivityCatchupTitle') }}
              </p>
              <p class="text-[11px] text-gray-600 dark:text-zinc-400">
                {{ t('ai.inactivityCatchupMessage') }}
              </p>
            </div>
          </div>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="rounded-xl bg-[#3E5725] px-3 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#3E5725]/90 active:scale-95 dark:bg-[#C8E695] dark:text-[#3E5725]"
              @click="
                triggerChapterTldr();
                aiStore.dismissInactivityBanner();
              "
            >
              {{ t('ai.viewCatchup') }}
            </button>
            <button
              type="button"
              class="rounded-lg p-1 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
              @click="aiStore.dismissInactivityBanner"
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
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <ThemeSettingsSheet
      :is-open="isSettingsOpen"
      :book-id="bookId"
      @close="handleCloseSettings"
      @change-pagination="setPaginationMode"
    />

    <ReaderSelectionBar @translate="handleTranslate" />

    <TranslationBottomSheet
      :is-open="isTranslationOpen"
      :result="activeTranslationResult"
      :book-id="bookId"
      :context-sentence="activeTranslationSentence"
      @close="handleCloseTranslation"
      @retry="(text: string) => handleTranslate(text, activeTranslationSentence ?? undefined)"
    />

    <HighlightNoteModal />

    <BookNotesDrawer @navigate="goToHighlight" />

    <QuoteCardModal />

    <NotesExportModal />

    <AiAssistantSheet />

    <AiChatDrawer
      :page-text="activePageText"
      @close="aiStore.closeChat"
    />

    <AiDictionaryModal @close="aiStore.closeDictionaryModal" />

    <AiKeyInstructionModal
      v-if="aiStore.isOnboardingModalOpen"
      @close="aiStore.closeOnboardingModal"
      @open-settings="aiStore.openSettingsModal"
    />

    <AiSettingsModal
      :is-open="aiStore.isSettingsModalOpen"
      @close="aiStore.closeSettingsModal"
    />
  </div>
</template>

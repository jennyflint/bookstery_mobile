import { shallowRef, markRaw } from 'vue';
import { PdfEngine } from '../services/engines/PdfEngine';
import { EpubEngine } from '../services/engines/EpubEngine';
import { Fb2Engine } from '../services/engines/Fb2Engine';
import { MobiEngine } from '../services/engines/MobiEngine';
import { DjvuEngine } from '../services/engines/DjvuEngine';
import type {
  BookRecord,
  HighlightRecord,
  ReaderEngineInterface,
  ReaderLocation,
  ReaderPaginationMode,
} from '../types';
import { useReaderStore } from '../stores/readerStore';
import { useReadingProgress } from './useReadingProgress';
import { useTextSelection } from './useTextSelection';

export function useReader() {
  const activeEngine = shallowRef<ReaderEngineInterface | null>(null);
  const readerStore = useReaderStore();
  const { startProgress, trackProgress } = useReadingProgress();
  const { clearSelection } = useTextSelection();

  /** Shows a new reading position and saves it. */
  const showLocation = (location: ReaderLocation): void => {
    readerStore.updateLocation(location);
    if (readerStore.currentBook) {
      trackProgress(readerStore.currentBook.id, location);
    }
  };

  const createEngine = (format: string): ReaderEngineInterface => {
    switch (format) {
      case 'pdf':
        return new PdfEngine();
      case 'epub':
        return new EpubEngine();
      case 'fb2':
        return new Fb2Engine();
      case 'mobi':
        return new MobiEngine();
      case 'djvu':
        return new DjvuEngine();
      default:
        throw new Error(`Unsupported book format: ${format}`);
    }
  };

  const openBook = async (
    container: HTMLElement,
    book: BookRecord,
    fileData: Uint8Array | ArrayBuffer | string,
  ): Promise<void> => {
    readerStore.setRendering(true);
    readerStore.setBook(book);

    if (activeEngine.value) {
      activeEngine.value.destroy();
      activeEngine.value = null;
    }

    let engine: ReaderEngineInterface | null = null;
    try {
      engine = markRaw(createEngine(book.format));
      activeEngine.value = engine;

      if (engine.setPaginationMode) {
        await engine.setPaginationMode(readerStore.settings.paginationMode);
      }

      if (engine.applyTheme) {
        engine.applyTheme(readerStore.currentThemeColors);
      }

      if (engine.setFontSize) {
        await engine.setFontSize(readerStore.settings.fontSize);
      }

      await engine.init(container, fileData, book.locator);
      // The book was closed while it was loading.
      if (activeEngine.value !== engine) return;

      if (engine.applyTheme) {
        engine.applyTheme(readerStore.currentThemeColors);
      }

      if (book.locator) {
        await engine.goTo(book.locator);
        if (activeEngine.value !== engine) return;
      }

      const initialLoc = engine.getCurrentLocation();
      readerStore.updateLocation(initialLoc);
      readerStore.registerPageNavigator(async (page: number) => {
        await goToLocator(String(page));
      });
      readerStore.registerTextSource(engine);

      // Attach location listener after initial position restoration so start position doesn't overwrite saved locator
      startProgress(book.id, initialLoc);
      engine.onLocationChange = showLocation;
    } catch (err) {
      // Errors of an engine that was destroyed while loading do not matter.
      if (engine && activeEngine.value !== engine) return;
      // Do not keep a half-initialised engine around: it holds DOM listeners and timers.
      if (activeEngine.value) {
        try {
          activeEngine.value.destroy();
        } catch (destroyErr) {
          console.warn('[useReader] Failed to destroy engine after open error:', destroyErr);
        }
        activeEngine.value = null;
      }
      readerStore.registerPageNavigator(null);
      readerStore.registerTextSource(null);
      throw err;
    } finally {
      readerStore.setRendering(false);
    }
  };

  const setPaginationMode = async (mode: ReaderPaginationMode): Promise<void> => {
    readerStore.setPaginationMode(mode);
    if (activeEngine.value?.setPaginationMode) {
      readerStore.setRendering(true);
      try {
        await activeEngine.value.setPaginationMode(mode);
      } finally {
        readerStore.setRendering(false);
      }
    }
  };

  const resetZoom = (): void => {
    activeEngine.value?.resetZoom?.();
  };

  const navigateWithEngine = async (
    navigate: (engine: ReaderEngineInterface) => Promise<void>,
  ): Promise<void> => {
    if (!activeEngine.value) return;
    clearSelection();
    resetZoom();
    readerStore.setRendering(true);
    try {
      const engine = activeEngine.value;
      await navigate(engine);
      // The book may have been closed in the meantime.
      if (activeEngine.value === engine) showLocation(engine.getCurrentLocation());
    } finally {
      readerStore.setRendering(false);
    }
  };

  const nextPage = (): Promise<void> => navigateWithEngine((engine) => engine.next());

  const prevPage = (): Promise<void> => navigateWithEngine((engine) => engine.prev());

  const goToLocator = async (locator: string): Promise<void> => {
    await navigateWithEngine((engine) => engine.goTo(locator));
  };

  /** Jumps to the exact place of a saved highlight / note. */
  const goToHighlight = async (highlight: HighlightRecord): Promise<void> => {
    await navigateWithEngine((engine) =>
      engine.goToHighlight ? engine.goToHighlight(highlight) : engine.goTo(highlight.locator),
    );
  };

  const goToPage = async (page: number): Promise<void> => {
    clearSelection();
    await readerStore.goToPage(page);
  };

  const applyTheme = (colors: { bg: string; text: string }): void => {
    activeEngine.value?.applyTheme?.(colors);
  };

  const applyFontSize = async (size: number): Promise<void> => {
    if (activeEngine.value?.setFontSize) {
      await activeEngine.value.setFontSize(size);
    }
  };

  const closeBook = (): void => {
    readerStore.clearTextSelection();
    clearSelection();
    readerStore.registerPageNavigator(null);
    readerStore.registerTextSource(null);
    if (activeEngine.value) {
      activeEngine.value.destroy();
      activeEngine.value = null;
    }
  };

  return {
    activeEngine,
    openBook,
    nextPage,
    prevPage,
    goToLocator,
    goToHighlight,
    goToPage,
    setPaginationMode,
    applyTheme,
    applyFontSize,
    resetZoom,
    closeBook,
  };
}

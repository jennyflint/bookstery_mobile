import { ref } from 'vue';
import { NativeReaderBridge, isNativeReaderBridgeAvailable } from '../services/NativeReaderBridge';
import { DeviceFileScannerService } from '../services/scanner/DeviceFileScannerService';
import { useLibraryStore } from '../stores/libraryStore';
import { useDeviceScanner } from './useDeviceScanner';
import type {
  NativeOpenFileRequest,
  OpenFileError,
  OpenFileIntentApi,
} from '../types/nativeBridge';
import type { PluginListenerHandle } from '@capacitor/core';
import type { Router } from 'vue-router';

/* Module-level state: one intent pipeline per app, shared with the notification component. */
const isOpening = ref(false);
const openFileError = ref<OpenFileError | null>(null);
const pipeline: {
  listener: Promise<PluginListenerHandle> | null;
  draining: boolean;
  rerun: boolean;
} = {
  listener: null,
  draining: false,
  rerun: false,
};

/** Returns the library id of the book to open, or null when the import produced none. */
async function resolveBookId(file: NativeOpenFileRequest): Promise<string | null> {
  const libraryStore = useLibraryStore();
  if (libraryStore.books.length === 0) {
    await libraryStore.loadBooks();
  }

  const candidateTitle = file.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
  // Another book may have the same name: the size tells them apart when Android reports it.
  const existing = libraryStore.findDuplicate({
    title: candidateTitle,
    file_size: file.size,
  });
  if (existing !== null) {
    return existing.id;
  }

  const { importViaBridge } = useDeviceScanner();
  const outcome = await importViaBridge(file.uri, file.name, candidateTitle);
  return outcome.bookId ?? null;
}

async function openRequest(router: Router, file: NativeOpenFileRequest): Promise<void> {
  if (new DeviceFileScannerService().determineFormat(file.name) === null) {
    openFileError.value = { kind: 'unsupported', fileName: file.name };
    return;
  }

  isOpening.value = true;
  try {
    const bookId = await resolveBookId(file);
    if (bookId === null || bookId === '') {
      openFileError.value = { kind: 'failed', fileName: file.name };
      return;
    }
    await router.push(`/reader/${bookId}`);
  } catch (err) {
    console.warn('[OpenFileIntent] Failed to open incoming file:', err);
    openFileError.value = { kind: 'failed', fileName: file.name };
  } finally {
    isOpening.value = false;
  }
}

/** Handles one waiting intent file, then recurses until the native queue is empty. */
async function drainPending(router: Router): Promise<void> {
  if (NativeReaderBridge.consumePendingOpenFile === undefined) {
    return;
  }
  const { file } = await NativeReaderBridge.consumePendingOpenFile();
  if (file === undefined) {
    return;
  }
  openFileError.value = null;
  await openRequest(router, file);
  await drainPending(router);
}

function requestDrain(router: Router): void {
  if (pipeline.draining) {
    // A file may land right after the running drain saw an empty queue: check once more.
    pipeline.rerun = true;
    return;
  }
  pipeline.draining = true;
  pipeline.rerun = false;
  drainPending(router)
    .catch((err: unknown) => {
      console.warn('[OpenFileIntent] Reading the pending file failed:', err);
    })
    .finally(() => {
      pipeline.draining = false;
      if (pipeline.rerun) {
        requestDrain(router);
      }
    });
}

/**
 * Handles books delivered through Android "Open with" / "Share": imports the file into the
 * library (or reuses the existing copy) and opens it in the reader.
 */
export function useOpenFileIntent(): OpenFileIntentApi {
  /** Call once after the router is ready: handles the launch intent and every later one. */
  const initOpenFileIntent = async (router: Router): Promise<void> => {
    if (!isNativeReaderBridgeAvailable() || pipeline.listener !== null) {
      return;
    }
    // Stored synchronously so concurrent calls cannot register the listener twice.
    pipeline.listener = NativeReaderBridge.addListener('openFileRequested', () => {
      requestDrain(router);
    });
    await pipeline.listener;
    requestDrain(router);
  };

  const dismissOpenFileError = (): void => {
    openFileError.value = null;
  };

  return { isOpening, openFileError, initOpenFileIntent, dismissOpenFileError };
}

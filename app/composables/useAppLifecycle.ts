import { onMounted, onUnmounted } from 'vue';
import { App, type AppState } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useReaderStore } from '../stores/readerStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { ScreenControlService } from '../services/ScreenControlService';
import { useReadingProgress } from './useReadingProgress';

export function useAppLifecycle() {
  const readerStore = useReaderStore();
  const settingsStore = useSettingsStore();
  const { flushProgress } = useReadingProgress();
  let appStateListener: { remove: () => void } | null = null;
  let isUnmounted = false;
  let webVisibilityHandler: (() => void) | null = null;

  const enableKeepAwake = async (): Promise<void> => {
    if (settingsStore.keepScreenAwake) {
      await ScreenControlService.setKeepAwake(true);
    }
  };

  const disableKeepAwake = async (): Promise<void> => {
    await ScreenControlService.setKeepAwake(false);
  };

  onMounted(async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        const listener = await App.addListener('appStateChange', async (state: AppState) => {
          if (!state.isActive) {
            await flushProgress();
            await disableKeepAwake();
          } else if (readerStore.currentBook) {
            await enableKeepAwake();
            await ScreenControlService.applyOrientation(settingsStore.orientationLock);
          }
        });
        if (isUnmounted) {
          void listener.remove();
        } else {
          appStateListener = listener;
        }
      } catch {
        // Silently handle listener registration failure
      }
    } else if (typeof document !== 'undefined') {
      webVisibilityHandler = async () => {
        if (document.visibilityState === 'hidden') {
          await flushProgress();
          await disableKeepAwake();
        } else if (document.visibilityState === 'visible' && readerStore.currentBook) {
          await enableKeepAwake();
          await ScreenControlService.applyOrientation(settingsStore.orientationLock);
        }
      };
      document.addEventListener('visibilitychange', webVisibilityHandler);
    }
  });

  onUnmounted(async () => {
    isUnmounted = true;

    if (appStateListener) {
      appStateListener.remove();
      appStateListener = null;
    }

    if (webVisibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', webVisibilityHandler);
      webVisibilityHandler = null;
    }

    await flushProgress();
    await disableKeepAwake();
  });

  return {
    enableKeepAwake,
    disableKeepAwake,
  };
}

import { defineNuxtPlugin } from '#app';
import { useScannerStore } from '../stores/scannerStore';

/**
 * Runs a single background scan of all active scan folders (plus the
 * Downloads folder on native) when the app is cold-started.
 * Resuming the app from background intentionally does NOT trigger a scan.
 */
export default defineNuxtPlugin((nuxtApp: { hook: (name: string, cb: () => void) => void }) => {
  let startupScanTriggered = false;

  nuxtApp.hook('app:mounted', () => {
    if (startupScanTriggered) {
      return;
    }
    startupScanTriggered = true;

    setTimeout(() => {
      const scannerStore = useScannerStore();
      scannerStore.runStartupScan().catch((err: unknown) => {
        console.warn('[auto-scan] Startup background scan error:', err);
      });
    }, 150);
  });
});

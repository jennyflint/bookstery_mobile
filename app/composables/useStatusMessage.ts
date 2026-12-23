import { onScopeDispose, ref } from 'vue';

const STATUS_DURATION_MS = 2500;

/** Result of an action, shown for a short time. */
export function useStatusMessage() {
  const statusMessage = ref<string | null>(null);
  const isStatusError = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearStatus = (): void => {
    clearTimeout(timer);
    statusMessage.value = null;
  };

  const showStatus = (message: string, isError: boolean = false): void => {
    clearStatus();
    statusMessage.value = message;
    isStatusError.value = isError;
    timer = setTimeout(clearStatus, STATUS_DURATION_MS);
  };

  onScopeDispose(() => clearTimeout(timer));

  return { statusMessage, isStatusError, showStatus, clearStatus };
}

import { useRouter } from 'vue-router';
import { getJobStep } from '../services/backend/chatBookJob';
import { shareChatBookFile } from '../services/backend/ChatBookFileService';
import { useChatBookStore } from '../stores/chatBookStore';
import type { ChatBookJob } from '../types';

/** Status text of a conversion job and the actions on its result. */
export function useChatBookJob() {
  const { t } = useI18n();
  const router = useRouter();
  const chatBookStore = useChatBookStore();

  const statusText = (job: ChatBookJob): string => {
    if (job.phase === 'failed') {
      return job.errorDetail ?? t(`chatBook.errors.${job.errorKey ?? 'unknown'}`);
    }
    if (job.phase === 'done' && job.outputFormat === 'html') {
      return t(job.resultFileUri ? 'chatBook.stage.savedToDocuments' : 'chatBook.stage.downloaded');
    }
    return t(`chatBook.stage.${job.phase === 'done' ? 'done' : getJobStep(job)}`);
  };

  const openResult = async (job: ChatBookJob): Promise<void> => {
    chatBookStore.closeNotice(job.id);
    await router.push(`/reader/${job.resultBookId}`);
  };

  const shareResult = async (job: ChatBookJob): Promise<void> => {
    if (!job.resultFileUri) {
      return;
    }
    try {
      await shareChatBookFile(job.resultTitle, job.resultFileUri);
    } catch {
      // The share sheet rejects when the user closes it.
    }
  };

  return { statusText, openResult, shareResult };
}

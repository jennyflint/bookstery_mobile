import { BackendNotSignedInError } from './BackendAuthService';
import { BackendApiError } from './BackendHttpClient';
import { ChatBookSourceError } from './chatBookSource';
import type { ChatBookJob, ChatBookJobErrorKey, ChatBookResponse } from '../../types';

const STORAGE_KEY = 'bookstery_chat_book_jobs';
const ACCOUNT_ERRORS = new Set([
  'INVALID_ID_TOKEN',
  'EMAIL_NOT_VERIFIED',
  'EMAIL_AUTH_REQUIRED',
  'USER_INACTIVE',
]);

export type ChatBookJobFailure = Pick<ChatBookJob, 'retryKind' | 'errorKey' | 'errorDetail'>;

function failure(
  errorKey: ChatBookJobErrorKey,
  retryKind: ChatBookJobFailure['retryKind'],
  errorDetail: string | null = null,
): ChatBookJobFailure {
  return { errorKey, retryKind, errorDetail };
}

/** True when the job waits for the server or for the download of its result. */
export function isJobFollowed(job: ChatBookJob): boolean {
  return job.serverId !== null && (job.phase === 'processing' || job.phase === 'downloading');
}

/** Steps a running job goes through, in order. */
export const JOB_STEPS = ['uploading', 'preparing', 'parsing', 'exporting', 'downloading'] as const;

export type ChatBookJobStep = (typeof JOB_STEPS)[number];

/** Step a running job is at. */
export function getJobStep(job: ChatBookJob): ChatBookJobStep {
  if (job.phase === 'uploading' || job.phase === 'downloading') {
    return job.phase;
  }
  return job.stage === 'parsing' || job.stage === 'exporting' ? job.stage : 'preparing';
}

export function isJobActive(job: ChatBookJob): boolean {
  return job.phase === 'uploading' || isJobFollowed(job);
}

/** An error worth waiting out: the next status request may succeed. */
export function isTransientError(err: unknown): boolean {
  return (
    err instanceof BackendApiError &&
    (err.isNetworkError || err.status === 429 || (err.status >= 500 && err.code === null))
  );
}

/** Explains a failed request. `retryKind` is what repeats the step that failed. */
export function describeRequestError(
  err: unknown,
  retryKind: 'upload' | 'server' | 'resume',
): ChatBookJobFailure {
  if (err instanceof ChatBookSourceError) {
    return failure(err.reason, err.reason === 'readFailed' ? retryKind : null);
  }
  if (err instanceof BackendNotSignedInError) {
    return failure('notSignedIn', retryKind);
  }
  if (!(err instanceof BackendApiError)) {
    return failure('unknown', retryKind);
  }
  if (err.code !== null && ACCOUNT_ERRORS.has(err.code)) {
    return failure('accountRejected', retryKind);
  }
  if (err.code === 'MOBILE_AUTH_NOT_CONFIGURED') {
    return failure('backendUnavailable', retryKind);
  }
  switch (err.status) {
    case 0:
      return failure('network', retryKind);
    case 400:
    case 413:
    case 415:
    case 422:
      return failure('fileRejected', null, err.detail);
    case 404:
      return failure('lost', 'upload');
    case 429:
      return failure('dailyLimit', retryKind, err.detail);
    case 503:
      return failure('parserUnavailable', retryKind);
    default:
      return failure('unknown', retryKind, err.detail);
  }
}

/** Explains a `failed` stage reported by the server. */
export function describeServerFailure(status: ChatBookResponse): ChatBookJobFailure {
  const retryKind = status.can_retry ? 'server' : null;
  switch (status.error_code) {
    case 'SOURCE_CONVERT_FAILED':
      return failure('sourceConvertFailed', null);
    case 'PARSING_FAILED':
    case 'PARSING_TIMEOUT':
      return failure('parsingFailed', retryKind);
    case 'BOOK_MODEL_NOT_FOUND':
    case 'EXPORT_FAILED':
    case 'EXPORT_TIMEOUT':
      return failure('exportFailed', retryKind);
    case 'DAILY_LIMIT':
      // The next status request starts the export by itself.
      return failure('dailyLimit', 'resume');
    default:
      return failure('unknown', retryKind);
  }
}

/** Reads saved jobs. An upload cut off by closing the app cannot continue, only start again. */
export function loadJobs(): ChatBookJob[] {
  try {
    const jobs = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as ChatBookJob[];
    return jobs.map((job) =>
      job.phase === 'uploading'
        ? { ...job, phase: 'failed', ...failure('interrupted', 'upload') }
        : job,
    );
  } catch {
    return [];
  }
}

export function saveJobs(jobs: ChatBookJob[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(jobs));
  } catch {
    // Without storage the jobs only live until the app is closed.
  }
}

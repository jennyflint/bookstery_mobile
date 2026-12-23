/**
 * Types of the "convert a book to a chat" feature, backed by the Bookstery
 * backend (`/api/v2/chat-book`).
 */

/** Dialogue parser of the backend: `spacy_llm` is the default, `llm` is more accurate and costlier. */
export type ChatBookParserMode = 'spacy_llm' | 'llm';

/** Parser mode reported back by the server (it may also report the legacy `spacy`). */
export type ChatBookServerParserMode = 'spacy' | ChatBookParserMode;

/** Formats the converted chat can be saved in. */
export type ChatBookOutputFormat = 'epub' | 'pdf' | 'html';

/** Output formats the reader opens: they are saved to the library. */
export type ChatBookLibraryFormat = Exclude<ChatBookOutputFormat, 'html'>;

/** Source formats the backend accepts for a chat book. */
export type ChatBookSourceFormat = 'epub' | 'fb2' | 'txt';

export type ChatBookStage = 'preparing' | 'parsing' | 'exporting' | 'ready' | 'failed';

export type ChatBookFailedStep = 'source' | 'parsing' | 'export';

export type ChatBookErrorCode =
  | 'SOURCE_CONVERT_FAILED'
  | 'PARSING_FAILED'
  | 'PARSING_TIMEOUT'
  | 'BOOK_MODEL_NOT_FOUND'
  | 'EXPORT_FAILED'
  | 'EXPORT_TIMEOUT'
  | 'DAILY_LIMIT';

/** `GET /api/v2/chat-book/{id}` response. */
export interface ChatBookResponse {
  id: string;
  name: string;
  parser_mode: ChatBookServerParserMode;
  llm_provider: string | null;
  stage: ChatBookStage;
  failed_step: ChatBookFailedStep | null;
  error_code: ChatBookErrorCode | null;
  error_message: string | null;
  can_retry: boolean;
  export_id: number | null;
  /** Relative path, set only when `stage === 'ready'`. */
  download_url: string | null;
  created_at: string;
  updated_at: string;
}

/** `GET /api/v2/check-access` response. */
export interface BackendAccessResponse {
  status: 'ok' | 'unavailable';
  database: boolean;
  redis: boolean;
  server_time: string;
}

/** Access and refresh tokens of the Bookstery backend. */
export interface BackendTokens {
  accessToken: string;
  refreshToken: string;
}

/** Raw token pair as the backend returns it. */
export interface BackendTokenResponse {
  access_token: string;
  refresh_token: string;
}

/** Union of the error body shapes the backend can return. */
export interface BackendErrorBody {
  detail?: string | unknown[];
  message?: string;
  error_type?: string;
  error?: string;
  type?: string;
}

/**
 * Where a conversion job stands on the device. `processing` follows the
 * server stage; the others are local steps around it.
 */
export type ChatBookJobPhase = 'uploading' | 'processing' | 'downloading' | 'done' | 'failed';

/** Why a job failed, as an i18n key suffix under `chatBook.errors`. */
export type ChatBookJobErrorKey =
  | 'notSignedIn'
  | 'accountRejected'
  | 'interrupted'
  | 'backendUnavailable'
  | 'network'
  | 'unsupportedFormat'
  | 'sourceMissing'
  | 'fileTooLarge'
  | 'fileRejected'
  | 'readFailed'
  | 'dailyLimit'
  | 'parserUnavailable'
  | 'lost'
  | 'sourceConvertFailed'
  | 'parsingFailed'
  | 'exportFailed'
  | 'downloadFailed'
  | 'saveFailed'
  | 'unknown';

/**
 * What a retry of a failed job does: uploads the book again, asks the server to
 * restart the failed step, or just continues following the server.
 */
export type ChatBookRetryKind = 'upload' | 'server' | 'resume';

/** A conversion of one library book, kept on the device across app restarts. */
export interface ChatBookJob {
  /** Local id of the job. */
  id: string;
  /** Server book id; null until the upload succeeds. */
  serverId: string | null;
  sourceBookId: string;
  sourceTitle: string;
  /** Title the converted book gets in the library. */
  resultTitle: string;
  parserMode: ChatBookParserMode;
  outputFormat: ChatBookOutputFormat;
  phase: ChatBookJobPhase;
  stage: ChatBookStage | null;
  /** Null when the job did not fail or a retry cannot help. */
  retryKind: ChatBookRetryKind | null;
  errorKey: ChatBookJobErrorKey | null;
  /** Text from the server to show to the user (e.g. the daily limit message). */
  errorDetail: string | null;
  /** Library id of the converted book once it is saved (EPUB and PDF). */
  resultBookId: string | null;
  /** URI of the saved file that the library cannot hold (HTML); absent in jobs saved before it was added. */
  resultFileUri?: string | null;
  /** The user closed the notice about this finished job: only the conversions page shows it. */
  isNoticeClosed?: boolean;
  createdAt: number;
}

/** Options chosen in the conversion dialog. */
export interface ChatBookConversionOptions {
  parserMode: ChatBookParserMode;
  outputFormat: ChatBookOutputFormat;
  resultTitle: string;
}

/** Native secure key-value storage (Android Keystore) for backend tokens. */
export interface BooksterySecureStoragePlugin {
  get: (options: { key: string }) => Promise<{ value: string | null }>;
  set: (options: { key: string; value: string }) => Promise<void>;
  remove: (options: { key: string }) => Promise<void>;
}

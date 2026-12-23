import type { PluginListenerHandle } from '@capacitor/core';
import type { Ref } from 'vue';
import type { Router } from 'vue-router';

export interface NativeScanDirectoryOptions {
  /** `content://` tree URI or a filesystem path (`/storage/emulated/0/...`, `file://...`). */
  uriOrPath: string;
  /** Extensions to match, with or without the leading dot (e.g. `.fb2.zip`). */
  extensions: string[];
  /** Directory levels to descend below the root; `0` scans the root only. Defaults to 24. */
  maxDepth?: number;
}

export interface NativeScannedFile {
  uri: string;
  /** Filesystem path when it can be derived, otherwise an empty string. */
  path: string;
  name: string;
  /** Matched extension without the leading dot. */
  extension: string;
  size: number;
  lastModified: number;
}

export interface NativeScanDirectoryResult {
  files: NativeScannedFile[];
}

export interface NativeResolveStreamableOptions {
  uriOrPath: string;
}

export interface NativeResolveStreamableResult {
  /** Absolute local path; pass it to `Capacitor.convertFileSrc()` to get a fetchable URL. */
  path: string;
  size: number;
  cached: boolean;
}

export interface NativeCopyToAppStorageOptions {
  uriOrPath: string;
  fileName: string;
  /** Directory inside the app files dir. Defaults to `books`. */
  destDir?: string;
}

export interface NativeCopyToAppStorageResult {
  /** SHA-256 of the file's Base64 text (the library's historical id scheme). */
  hash: string;
  size: number;
  path: string;
  /** Path relative to the app files dir (`Directory.Data`). */
  relativePath: string;
}

export interface NativeSaveToPublicFolderOptions {
  /** `file://` URI or path of a file inside the app cache. */
  path: string;
  /** Name to show to the user; its extension decides between the gallery and Downloads. */
  fileName: string;
}

export interface NativePdfThumbnailOptions {
  uriOrPath: string;
  bookId: string;
  maxWidth?: number;
}

export interface NativePdfThumbnailResult {
  path: string;
  width: number;
  height: number;
}

export interface NativeStoragePermissionStatus {
  granted: boolean;
  allFilesAccessRequired: boolean;
  requested: boolean;
  sdkVersion: number;
}

export interface NativeVolumeKeyEvent {
  direction: 'up' | 'down';
}

export interface NativeScanDownloadsOptions {
  extensions?: string[];
  maxDepth?: number;
}

/** File handed to the app through an Android "Open with" (ACTION_VIEW) or "Share" (ACTION_SEND) intent. */
export interface NativeOpenFileRequest {
  /** `content://` or `file://` URI granted by the sending app. */
  uri: string;
  /** Display name, with an extension restored from the MIME type when the provider omits it. */
  name: string;
  /** Size in bytes, or `-1` when the provider does not report it. */
  size: number;
  mimeType: string;
}

export interface NativeConsumeOpenFileResult {
  /** Present only when an intent file is waiting; it is cleared once returned. */
  file?: NativeOpenFileRequest;
}

export type OpenFileErrorKind = 'unsupported' | 'failed';

export interface OpenFileError {
  kind: OpenFileErrorKind;
  fileName: string;
}

export interface OpenFileIntentApi {
  /** True while an incoming file is being imported. */
  isOpening: Ref<boolean>;
  openFileError: Ref<OpenFileError | null>;
  initOpenFileIntent: (router: Router) => Promise<void>;
  dismissOpenFileError: () => void;
}

export interface NativeOpenGoogleTranslateOptions {
  text: string;
  targetLang: string;
}

export interface NativeOpenGoogleTranslateResult {
  openedIn: 'app' | 'web';
}

export interface NativeReaderBridgePlugin {
  scanDirectory: (options: NativeScanDirectoryOptions) => Promise<NativeScanDirectoryResult>;
  scanDownloads?: (options?: NativeScanDownloadsOptions) => Promise<NativeScanDirectoryResult>;
  resolveStreamableUrl: (
    options: NativeResolveStreamableOptions,
  ) => Promise<NativeResolveStreamableResult>;
  copyToAppStorage: (
    options: NativeCopyToAppStorageOptions,
  ) => Promise<NativeCopyToAppStorageResult>;
  /** Copies a file to Pictures/Bookstery (images) or Download/Bookstery (other files). */
  saveToPublicFolder: (options: NativeSaveToPublicFolderOptions) => Promise<void>;
  generatePdfThumbnail: (options: NativePdfThumbnailOptions) => Promise<NativePdfThumbnailResult>;
  checkStoragePermission: () => Promise<NativeStoragePermissionStatus>;
  requestStoragePermission: (options?: { uri?: string }) => Promise<NativeStoragePermissionStatus>;
  setVolumeInterception: (options: { enabled: boolean }) => Promise<{ enabled: boolean }>;
  isInterceptionEnabled: () => Promise<{ enabled: boolean }>;
  exitApp: () => Promise<void>;
  /** Opens the Google Translate app with the text prefilled (website if the app is missing). */
  openGoogleTranslate?: (
    options: NativeOpenGoogleTranslateOptions,
  ) => Promise<NativeOpenGoogleTranslateResult>;
  consumePendingOpenFile?: () => Promise<NativeConsumeOpenFileResult>;
  addListener: ((
    eventName: 'volumeKeyPressed',
    listenerFunc: (event: NativeVolumeKeyEvent) => void,
  ) => Promise<PluginListenerHandle>) &
    ((eventName: 'backButtonPressed', listenerFunc: () => void) => Promise<PluginListenerHandle>) &
    ((eventName: 'openFileRequested', listenerFunc: () => void) => Promise<PluginListenerHandle>);
  removeAllListeners: () => Promise<void>;
}

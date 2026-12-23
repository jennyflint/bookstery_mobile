import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { NativeReaderBridge } from '../NativeReaderBridge';
import type { ExportedDocumentPayload, ShareExportOptions } from '../../types';

/** Separate folders: saving deletes its file, while another app may still read a shared one. */
const SHARED_FOLDER = 'exports';
const SAVING_FOLDER = 'exports-saving';

/** File name part for a book title in any alphabet; without the extension. */
export function toExportFileName(title: string, maxLength: number): string {
  const name = Array.from(title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '_'))
    .slice(0, maxLength)
    .join('')
    .replace(/^_+|_+$/g, '');
  return name || 'book';
}

/** Saves an image to the gallery and any other file to Download/Bookstery. */
export async function saveExportedFile(file: ExportedDocumentPayload): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    downloadInBrowser(file);
    return;
  }
  const uri = await writeToCache(file, SAVING_FOLDER);
  try {
    await NativeReaderBridge.saveToPublicFolder({ path: uri, fileName: file.fileName });
  } finally {
    await Filesystem.deleteFile({
      path: `${SAVING_FOLDER}/${file.fileName}`,
      directory: Directory.Cache,
    }).catch(() => {});
  }
}

/** Opens the share dialog. Returns false when the user closed it without sharing. */
export async function shareExportedFile(
  file: ExportedDocumentPayload,
  { title, text }: ShareExportOptions,
): Promise<boolean> {
  try {
    if (Capacitor.isNativePlatform()) {
      const url = await writeToCache(file, SHARED_FOLDER);
      const { Share } = await import('@capacitor/share');
      await Share.share({ title, text, url, dialogTitle: title });
      return true;
    }
    const files = [toBrowserFile(file)];
    if (typeof navigator.share === 'function' && navigator.canShare?.({ files })) {
      await navigator.share({ title, text, files });
      return true;
    }
  } catch (err) {
    if (isShareCanceled(err)) {
      return false;
    }
    throw err;
  }
  downloadInBrowser(file);
  return true;
}

async function writeToCache(file: ExportedDocumentPayload, folder: string): Promise<string> {
  const { uri } = await Filesystem.writeFile({
    path: `${folder}/${file.fileName}`,
    data: file.content,
    directory: Directory.Cache,
    recursive: true,
    // Without an encoding the plugin takes the data for Base64.
    encoding: file.isBase64 ? undefined : Encoding.UTF8,
  });
  return uri;
}

/** The Share plugin rejects with "Share canceled", browsers with an AbortError. */
function isShareCanceled(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || /cancell?ed/i.test(err.message));
}

function toBrowserFile(file: ExportedDocumentPayload): File {
  const data = file.isBase64
    ? Uint8Array.from(atob(file.content), (char) => char.charCodeAt(0))
    : file.content;
  return new File([data], file.fileName, { type: file.mimeType });
}

function downloadInBrowser(file: ExportedDocumentPayload): void {
  const url = URL.createObjectURL(toBrowserFile(file));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.js?url';

/**
 * Points pdf.js to the worker shipped with the app. The setting is global, so everything that
 * opens a PDF must use this function: a remote URL would break all PDFs while offline.
 */
export function initPdfWorker(): void {
  if (
    typeof window !== 'undefined' &&
    'GlobalWorkerOptions' in pdfjsLib &&
    pdfjsLib.GlobalWorkerOptions &&
    !pdfjsLib.GlobalWorkerOptions.workerSrc
  ) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
}

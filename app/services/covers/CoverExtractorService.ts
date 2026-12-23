import * as pdfjsLib from 'pdfjs-dist';
import JSZip from 'jszip';
import type { BookFormat } from '../../types';
import { MobiParser } from '../engines/MobiParser';
import { isDjVuBuffer, parseDjVuDocument } from '../engines/DjvuParser';
import { decodeFb2Bytes, readFb2Archive } from '../engines/fb2Text';
import { initPdfWorker } from '../engines/pdfWorker';

const IMAGE_DECODE_TIMEOUT_MS = 1_000;

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.trim().replace(/\s/g, '');
  const binaryString = atob(clean);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function canvasToWebpBytes(
  canvas: HTMLCanvasElement,
  quality: number = 0.8,
): Promise<Uint8Array | null> {
  try {
    if (typeof canvas.toBlob === 'function') {
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), 'image/webp', quality);
      });
      if (blob) {
        const buffer = await blob.arrayBuffer();
        return new Uint8Array(buffer);
      }
    }
    if (typeof canvas.toDataURL === 'function') {
      const dataUrl = canvas.toDataURL('image/webp', quality);
      if (dataUrl && dataUrl.startsWith('data:')) {
        const base64 = dataUrl.split(',')[1] || '';
        return base64ToUint8Array(base64);
      }
    }
  } catch {}
  return null;
}

/** An embedded image as something a canvas can draw, or null when the browser cannot decode it. */
async function decodeImage(
  imageData: Uint8Array,
  mimeType: string,
): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void } | null> {
  const blob = new Blob([imageData as BlobPart], { type: mimeType });
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Not a raster image (e.g. SVG): the <img> element may still show it.
    }
  }

  const url = URL.createObjectURL(blob);
  const img = new Image();
  const isLoaded = await new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    setTimeout(() => resolve(false), IMAGE_DECODE_TIMEOUT_MS);
    img.src = url;
  });
  if (!isLoaded || !img.naturalWidth || !img.naturalHeight) {
    URL.revokeObjectURL(url);
    return null;
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    release: () => URL.revokeObjectURL(url),
  };
}

async function convertImageBytesToWebP(
  imageData: Uint8Array,
  mimeType: string = 'image/jpeg',
  maxWidth: number = 300,
  quality: number = 0.8,
): Promise<Uint8Array> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return imageData;
  }

  let image: Awaited<ReturnType<typeof decodeImage>> = null;
  try {
    image = await decodeImage(imageData, mimeType);
    if (!image) {
      return imageData;
    }

    let targetWidth = image.width;
    let targetHeight = image.height;
    if (targetWidth > maxWidth) {
      targetHeight = Math.round((targetHeight * maxWidth) / targetWidth);
      targetWidth = maxWidth;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return imageData;
    }

    ctx.drawImage(image.source, 0, 0, targetWidth, targetHeight);
    const webpBytes = await canvasToWebpBytes(canvas, quality);
    canvas.width = 0;
    canvas.height = 0;
    return webpBytes || imageData;
  } catch {
    return imageData;
  } finally {
    image?.release();
  }
}

async function normalizeToUint8Array(
  data: Uint8Array | ArrayBuffer | Blob | string,
): Promise<Uint8Array> {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    const buffer = await data.arrayBuffer();
    return new Uint8Array(buffer);
  }
  if (typeof data === 'string') {
    if (data.startsWith('data:')) {
      const base64 = data.split(',')[1] || '';
      return base64ToUint8Array(base64);
    }
    try {
      return base64ToUint8Array(data);
    } catch {
      return new TextEncoder().encode(data);
    }
  }
  throw new Error('Unsupported book data type for cover extraction');
}

function resolveRelativePath(basePath: string, relativePath: string): string {
  const dir = basePath.includes('/') ? basePath.substring(0, basePath.lastIndexOf('/') + 1) : '';
  const combined = dir + relativePath;
  const parts = combined.split('/');
  const resolvedParts: string[] = [];
  for (const part of parts) {
    if (part === '.' || part === '') {
      continue;
    }
    if (part === '..') {
      resolvedParts.pop();
    } else {
      resolvedParts.push(part);
    }
  }
  return resolvedParts.join('/');
}

export class CoverExtractorService {
  async extractCover(
    format: BookFormat,
    data: Uint8Array | ArrayBuffer | Blob | string,
  ): Promise<Uint8Array | null> {
    switch (format) {
      case 'pdf':
        return this.extractPdfCover(data);
      case 'epub':
        return this.extractEpubCover(data);
      case 'fb2':
        return this.extractFb2Cover(data);
      case 'mobi':
        return this.extractMobiCover(data);
      case 'djvu':
        return this.extractDjvuCover(data);
      default:
        return null;
    }
  }

  async extractPdfCover(data: Uint8Array | ArrayBuffer | Blob | string): Promise<Uint8Array | null> {
    initPdfWorker();
    const rawBytes = await normalizeToUint8Array(data);
    let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
    let page: pdfjsLib.PDFPageProxy | null = null;

    try {
      const loadingTask = pdfjsLib.getDocument({
        data: rawBytes,
        cMapPacked: true,
        // A crafted font could otherwise run its own script in the app (CVE-2024-4367).
        isEvalSupported: false,
      });
      pdfDoc = await loadingTask.promise;

      if (pdfDoc.numPages < 1) {
        return null;
      }

      page = await pdfDoc.getPage(1);
      const unscaledViewport = page.getViewport({ scale: 1.0 });
      const scale = unscaledViewport.width > 300 ? 300 / unscaledViewport.width : 1.0;
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const canvasContext = canvas.getContext('2d');
      if (!canvasContext) {
        throw new Error('Canvas 2D context unavailable');
      }

      const renderTask = page.render({
        canvasContext,
        viewport,
      });
      await renderTask.promise;

      const webpBytes = await canvasToWebpBytes(canvas, 0.8);
      if (webpBytes && webpBytes.length > 0) {
        return webpBytes;
      }
      return new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]);
    } finally {
      if (page) {
        try {
          page.cleanup();
        } catch {}
        page = null;
      }
      if (pdfDoc) {
        try {
          await pdfDoc.destroy();
        } catch {}
        pdfDoc = null;
      }
    }
  }

  async extractEpubCover(data: Uint8Array | ArrayBuffer | Blob | string): Promise<Uint8Array | null> {
    const rawBytes = await normalizeToUint8Array(data);
    const zip = await JSZip.loadAsync(rawBytes);

    const containerEntry = zip.file('META-INF/container.xml');
    if (!containerEntry) {
      return null;
    }

    const containerXml = await containerEntry.async('string');
    const parser = new DOMParser();
    const containerDoc = parser.parseFromString(containerXml, 'application/xml');

    const rootfile = containerDoc.querySelector('rootfile');
    let opfPath = rootfile ? rootfile.getAttribute('full-path') : null;

    if (!opfPath) {
      const opfMatch = containerXml.match(/full-path=["']([^"']+)["']/i);
      if (opfMatch) {
        opfPath = opfMatch[1];
      }
    }

    if (!opfPath) {
      return null;
    }

    let opfEntry = zip.file(opfPath);
    if (!opfEntry) {
      const targetPath = opfPath.toLowerCase();
      const foundName = Object.keys(zip.files).find((k) => k.toLowerCase() === targetPath);
      if (foundName) {
        opfEntry = zip.file(foundName);
      }
    }

    if (!opfEntry) {
      return null;
    }

    const opfXml = await opfEntry.async('string');
    const opfDoc = parser.parseFromString(opfXml, 'application/xml');

    let coverHref: string | null = null;
    let coverMediaType: string | null = null;

    const items = Array.from(opfDoc.querySelectorAll('item'));

    const coverImagePropItem = items.find((item) => {
      const props = item.getAttribute('properties') || '';
      return props.split(/\s+/).includes('cover-image');
    });

    if (coverImagePropItem) {
      coverHref = coverImagePropItem.getAttribute('href');
      coverMediaType = coverImagePropItem.getAttribute('media-type');
    }

    if (!coverHref) {
      const coverIdItem = items.find((item) => {
        const id = (item.getAttribute('id') || '').toLowerCase();
        return id === 'cover' || id === 'cover-image' || id === 'coverimage';
      });
      if (coverIdItem) {
        coverHref = coverIdItem.getAttribute('href');
        coverMediaType = coverIdItem.getAttribute('media-type');
      }
    }

    if (!coverHref) {
      const metaCover = opfDoc.querySelector('meta[name="cover"]');
      if (metaCover) {
        const coverId = metaCover.getAttribute('content');
        if (coverId) {
          const itemByMeta = items.find((item) => item.getAttribute('id') === coverId);
          if (itemByMeta) {
            coverHref = itemByMeta.getAttribute('href');
            coverMediaType = itemByMeta.getAttribute('media-type');
          }
        }
      }
    }

    if (!coverHref) {
      const fallbackImageItem = items.find((item) => {
        const href = (item.getAttribute('href') || '').toLowerCase();
        const media = (item.getAttribute('media-type') || '').toLowerCase();
        return media.startsWith('image/') && href.includes('cover');
      });
      if (fallbackImageItem) {
        coverHref = fallbackImageItem.getAttribute('href');
        coverMediaType = fallbackImageItem.getAttribute('media-type');
      }
    }

    if (!coverHref) {
      return null;
    }

    const resolvedCoverPath = resolveRelativePath(opfPath, decodeURIComponent(coverHref));
    let imageEntry = zip.file(resolvedCoverPath);

    if (!imageEntry) {
      const fileName = resolvedCoverPath.split('/').pop()?.toLowerCase();
      if (fileName) {
        const foundKey = Object.keys(zip.files).find(
          (k) => k.toLowerCase().endsWith(`/${fileName}`) || k.toLowerCase() === fileName,
        );
        if (foundKey) {
          imageEntry = zip.file(foundKey);
        }
      }
    }

    if (!imageEntry) {
      return null;
    }

    const rawImageBytes = await imageEntry.async('uint8array');
    return await convertImageBytesToWebP(rawImageBytes, coverMediaType || 'image/jpeg', 300, 0.8);
  }

  async extractFb2Cover(data: Uint8Array | ArrayBuffer | Blob | string): Promise<Uint8Array | null> {
    const rawBytes = await normalizeToUint8Array(data);
    const fb2Bytes = await readFb2Archive(rawBytes);
    if (!fb2Bytes) {
      return null;
    }
    const xmlString = decodeFb2Bytes(fb2Bytes);

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlString, 'text/xml');

    if (doc.querySelector('parsererror')) {
      return null;
    }

    const coverpage = doc.querySelector('coverpage');
    if (!coverpage) {
      return null;
    }

    const imageTag = coverpage.querySelector('image');
    if (!imageTag) {
      return null;
    }

    const rawHref =
      imageTag.getAttribute('l:href') ||
      imageTag.getAttribute('xlink:href') ||
      imageTag.getAttribute('href') ||
      '';

    const coverId = rawHref.replace(/^#/, '').trim();
    if (!coverId) {
      return null;
    }

    const binaries = Array.from(doc.querySelectorAll('binary'));
    const targetBinary = binaries.find((bin) => {
      const id = bin.getAttribute('id') || '';
      return id.trim().toLowerCase() === coverId.toLowerCase();
    });

    if (!targetBinary) {
      return null;
    }

    const base64Data = (targetBinary.textContent || '').trim().replace(/\s/g, '');
    if (!base64Data) {
      return null;
    }

    const contentType = targetBinary.getAttribute('content-type') || 'image/jpeg';
    const decodedBytes = base64ToUint8Array(base64Data);
    return await convertImageBytesToWebP(decodedBytes, contentType, 300, 0.8);
  }

  async extractMobiCover(
    data: Uint8Array | ArrayBuffer | Blob | string,
  ): Promise<Uint8Array | null> {
    try {
      const cover = MobiParser.extractCover(await normalizeToUint8Array(data));
      return cover ? await convertImageBytesToWebP(cover.bytes, cover.mimeType, 300, 0.8) : null;
    } catch {
      return null;
    }
  }

  async extractDjvuCover(data: Uint8Array | ArrayBuffer | Blob | string): Promise<Uint8Array | null> {
    const rawBytes = await normalizeToUint8Array(data);
    if (!isDjVuBuffer(rawBytes)) {
      return null;
    }

    try {
      const doc = await parseDjVuDocument(rawBytes);
      if (doc.getPagesQuantity() < 1) {
        return null;
      }

      const page = await doc.getPage(1);
      const width = page.getWidth();
      const height = page.getHeight();
      if (width <= 0 || height <= 0) {
        return null;
      }

      const scale = width > 300 ? 300 / width : 1.0;
      const targetWidth = Math.max(1, Math.floor(width * scale));
      const targetHeight = Math.max(1, Math.floor(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return null;
      }

      const imgData = page.getImageData(true);
      if (targetWidth === width && targetHeight === height) {
        ctx.putImageData(imgData, 0, 0);
      } else {
        const off = document.createElement('canvas');
        off.width = width;
        off.height = height;
        const offCtx = off.getContext('2d');
        if (offCtx) {
          offCtx.putImageData(imgData, 0, 0);
          ctx.drawImage(off, 0, 0, targetWidth, targetHeight);
          off.width = 0;
          off.height = 0;
        }
      }

      page.reset();
      const webpBytes = await canvasToWebpBytes(canvas, 0.8);
      canvas.width = 0;
      canvas.height = 0;

      if (webpBytes && webpBytes.length > 0) {
        return webpBytes;
      }
      return new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]);
    } catch (err) {
      console.error('Failed to extract DjVu cover:', err);
      return null;
    }
  }
}

export function extractMobiMetadata(buffer: Uint8Array): {
  title?: string;
  author?: string;
  description?: string;
} {
  return MobiParser.extractMetadata(buffer);
}


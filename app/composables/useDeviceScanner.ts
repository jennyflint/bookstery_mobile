import { Directory, Filesystem } from '@capacitor/filesystem';
import { ref } from 'vue';
import { extractMobiMetadata } from '../services/covers/CoverExtractorService';
import { CoverGenerationQueueService } from '../services/covers/CoverGenerationQueueService';
import { ScanDirectoryRepository } from '../services/database/ScanDirectoryRepository';
import { SqliteService } from '../services/database/SqliteService';
import {
  NativeReaderBridge,
  fetchBookBytes,
  isNativeReaderBridgeAvailable,
  toWebViewUrl,
} from '../services/NativeReaderBridge';
import { AutoScanService } from '../services/scanner/AutoScanService';
import { DeviceFileScannerService } from '../services/scanner/DeviceFileScannerService';
import { FileHashService, computeCanonicalBookId } from '../services/scanner/FileHashService';
import { useLibraryStore } from '../stores/libraryStore';
import type { AddBookResult, BookRecord, ImportFilesResult, ScannedFile } from '../types';

/**
 * Memory-safe conversion of Blob or File to Base64 without string iteration spikes
 */
async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = reader.result as string;
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function useDeviceScanner() {
  const isScanning = ref(false);
  const scanProgress = ref(0);
  const scannedFiles = ref<ScannedFile[]>([]);
  const duplicateNotice = ref<string | null>(null);
  const hasStoragePermissionError = ref(false);
  const scannerService = new DeviceFileScannerService();
  const libraryStore = useLibraryStore();
  const coverQueue = CoverGenerationQueueService.getInstance();

  const scanDevice = async (): Promise<ScannedFile[]> => {
    isScanning.value = true;
    scannedFiles.value = [];
    hasStoragePermissionError.value = false;
    try {
      await libraryStore.loadBooks();
      const documentsFiles = await scannerService.scanDirectory('', Directory.Documents);
      const combined = [...documentsFiles];

      try {
        const repo = ScanDirectoryRepository.getInstance();
        const activeDirs = await repo.getActiveDirectories();
        const autoScanner = AutoScanService.getInstance();
        for (const dir of activeDirs) {
          const { path, directory } = autoScanner.resolveDirectoryTarget(dir.uri);
          const dirFiles = await scannerService.scanDirectory(path, directory);
          combined.push(...dirFiles);
        }
      } catch {}

      if (isNativeReaderBridgeAvailable()) {
        try {
          let permissionStatus = await NativeReaderBridge.checkStoragePermission();
          if (!permissionStatus.granted) {
            permissionStatus = await NativeReaderBridge.requestStoragePermission();
          }
          if (permissionStatus.granted) {
            const downloadScan = await NativeReaderBridge.scanDirectory({
              uriOrPath: '/storage/emulated/0/Download',
              extensions: [
                'pdf',
                'epub',
                'fb2',
                'fb2.zip',
                'mobi',
                'azw',
                'azw3',
                'kf8',
                'djvu',
                'djv',
              ],
            });
            for (const file of downloadScan.files) {
              const format = scannerService.determineFormat(file.name);
              if (format) {
                combined.push({
                  name: file.name,
                  path: file.uri || file.path,
                  size: file.size,
                  format,
                });
              }
            }
          } else {
            hasStoragePermissionError.value = true;
          }
        } catch (err) {
          console.warn('[DeviceScanner] Download directory scan failed:', err);
        }
      }

      const uniqueMap = new Map<string, ScannedFile>();
      for (const f of combined) {
        const normKey = f.path.replace(/^file:\/\//, '');
        if (uniqueMap.has(normKey)) {
          continue;
        }
        const title = f.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
        const isDuplicate = libraryStore.isDuplicate({
          title,
          file_path: f.path,
          file_size: f.size,
        });
        f.isDuplicate = isDuplicate;
        uniqueMap.set(normKey, f);
      }
      if (!hasStoragePermissionError.value) {
        try {
          await AutoScanService.getInstance().cleanupDuplicatedSandboxBooks();
        } catch (err) {
          console.warn('[DeviceScanner] Sandbox cleanup error in scanDevice:', err);
        }
      }
      scannedFiles.value = Array.from(uniqueMap.values());
      return scannedFiles.value;
    } finally {
      isScanning.value = false;
    }
  };

  const importFiles = async (files: ScannedFile[]): Promise<ImportFilesResult> => {
    isScanning.value = true;
    scanProgress.value = 0;
    let importedCount = 0;
    let duplicateCount = 0;

    try {
      await libraryStore.loadBooks();

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.isDuplicate) {
          duplicateCount++;
          scanProgress.value = Math.round(((i + 1) / files.length) * 100);
          continue;
        }

        try {
          const normalizedPath = file.path.replace(/^file:\/\//, '');
          const isDeviceStorage =
            normalizedPath.startsWith('/storage/') ||
            normalizedPath.startsWith('/sdcard/') ||
            (normalizedPath.startsWith('/') && !normalizedPath.startsWith('/data/'));

          if (isDeviceStorage) {
            const format = file.format || scannerService.determineFormat(file.name);
            if (!format) {
              scanProgress.value = Math.round(((i + 1) / files.length) * 100);
              continue;
            }
            const candidateTitle = file.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
            const hash = await computeCanonicalBookId(file.name, file.size);

            let existing = libraryStore.findDuplicate({
              id: hash,
              file_path: normalizedPath,
              title: candidateTitle,
              file_size: file.size,
            });

            if (!existing) {
              existing =
                libraryStore.books.find((b) => {
                  if (!b.file_path) return false;
                  const match = /^books\/[0-9a-f]{8,}_(.+)$/i.exec(b.file_path);
                  if (!match) return false;
                  const originalName = match[1];
                  return (
                    originalName === file.name &&
                    (!b.file_size ||
                      b.file_size === file.size ||
                      Math.abs((b.file_size || 0) - file.size) < 100)
                  );
                }) || null;
            }

            if (existing) {
              const match = /^books\/[0-9a-f]{8,}_(.+)$/i.exec(existing.file_path);
              if (match) {
                const oldSandboxPath = existing.file_path;
                await SqliteService.getInstance().updateFilePathAndSize(
                  existing.id,
                  normalizedPath,
                  file.size,
                );
                existing.file_path = normalizedPath;
                existing.file_size = file.size;
                try {
                  await Filesystem.deleteFile({
                    path: oldSandboxPath,
                    directory: Directory.Data,
                  });
                } catch {}
              }
              duplicateCount++;
            } else {
              const now = Date.now();
              const bookRecord: BookRecord = {
                id: hash,
                title: candidateTitle,
                author: null,
                format,
                file_path: normalizedPath,
                cover_path: null,
                locator:
                  format === 'pdf' || format === 'djvu'
                    ? '1'
                    : format === 'fb2'
                      ? 'fb2-p-0'
                      : format === 'mobi'
                        ? 'mobi-p-0'
                        : '',
                progress_percentage: 0,
                total_items: 0,
                last_read_at: now,
                updated_at: now,
                file_size: file.size,
                file_hash: hash,
              };

              const addResult = await libraryStore.addBook(bookRecord);
              if (addResult.success) {
                importedCount++;
                void (async () => {
                  try {
                    if (format === 'pdf' && isNativeReaderBridgeAvailable()) {
                      try {
                        const thumbnail = await NativeReaderBridge.generatePdfThumbnail({
                          uriOrPath: normalizedPath,
                          bookId: bookRecord.id,
                          maxWidth: 360,
                        });
                        await libraryStore.updateCover(bookRecord.id, toWebViewUrl(thumbnail.path));
                        return;
                      } catch {
                        // Fall through to coverQueue
                      }
                    }
                    const bytes = await fetchBookBytes(normalizedPath);
                    if (bytes && bytes.byteLength > 0) {
                      if (format === 'mobi') {
                        try {
                          const meta = extractMobiMetadata(bytes);
                          if (meta.title && meta.title !== bookRecord.title) {
                            bookRecord.title = meta.title;
                            await SqliteService.getInstance().upsertBook(bookRecord);
                          }
                          if (meta.author && meta.author !== bookRecord.author) {
                            bookRecord.author = meta.author;
                            await SqliteService.getInstance().upsertBook(bookRecord);
                          }
                        } catch {}
                      }
                      const coverPath = await coverQueue.enqueue(
                        bookRecord.id,
                        bookRecord.format,
                        bytes,
                      );
                      if (coverPath) {
                        await libraryStore.updateCover(bookRecord.id, coverPath);
                      }
                    }
                  } catch {
                    // Missing cover must never fail import
                  }
                })();
              } else if (addResult.isDuplicate) {
                duplicateCount++;
              }
            }
          } else if (file.path.startsWith('content://') && isNativeReaderBridgeAvailable()) {
            const candidateTitle = file.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
            const outcome = await importViaBridge(file.path, file.name, candidateTitle);
            if (outcome.status === 'imported') {
              importedCount++;
            } else if (outcome.status === 'duplicate') {
              duplicateCount++;
            }
          } else {
            const imported = await scannerService.importBookFile(
              file.path,
              Directory.Documents,
              libraryStore.books,
            );
            if (imported) {
              const addResult = await libraryStore.addBook(imported);
              if (addResult.success) {
                importedCount++;

                let fileContent: string | ArrayBuffer | Uint8Array | Blob | undefined;
                try {
                  const readRes = await Filesystem.readFile({
                    path: imported.file_path,
                    directory: Directory.Data,
                  });
                  fileContent = readRes.data;
                } catch {
                  try {
                    const readRes = await Filesystem.readFile({
                      path: file.path,
                      directory: Directory.Documents,
                    });
                    fileContent = readRes.data;
                  } catch {}
                }

                if (fileContent) {
                  coverQueue.enqueue(imported.id, imported.format, fileContent).then((coverPath) => {
                    if (coverPath) {
                      libraryStore.updateCover(imported.id, coverPath);
                    }
                  });
                }
              } else if (addResult.isDuplicate) {
                duplicateCount++;
              }
            } else {
              duplicateCount++;
            }
          }
        } catch (err) {
          console.warn(`[DeviceScanner] Failed to import ${file.name}:`, err);
        }
        scanProgress.value = Math.round(((i + 1) / files.length) * 100);
      }
      try {
        await AutoScanService.getInstance().cleanupDuplicatedSandboxBooks();
      } catch (err) {
        console.warn('[DeviceScanner] Sandbox cleanup error in importFiles:', err);
      }
      return { importedCount, duplicateCount };
    } finally {
      isScanning.value = false;
      scanProgress.value = 0;
    }
  };

  const importBook = async (file: File): Promise<AddBookResult> => {
    isScanning.value = true;
    duplicateNotice.value = null;
    try {
      await libraryStore.loadBooks();

      const candidateTitle = file.name.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
      const existingByTitle = libraryStore.findDuplicate({
        title: candidateTitle,
        file_size: file.size,
      });
      if (existingByTitle) {
        duplicateNotice.value = candidateTitle;
        return { success: false, isDuplicate: true, book: existingByTitle };
      }

      const arrayBuffer = await file.arrayBuffer();
      const base64 = await blobToBase64(file);

      const hash = await computeCanonicalBookId(file.name, file.size);
      const existingByHash = libraryStore.findDuplicate({ id: hash });
      if (existingByHash) {
        duplicateNotice.value = existingByHash.title;
        return { success: false, isDuplicate: true, book: existingByHash };
      }

      const format = scannerService.determineFormat(file.name);
      if (!format) {
        duplicateNotice.value = candidateTitle;
        return { success: false, isDuplicate: false };
      }

      const destinationPath = `books/${hash}_${file.name}`;
      await Filesystem.writeFile({
        path: destinationPath,
        data: base64,
        directory: Directory.Data,
        recursive: true,
      });

      const initialLocator =
        format === 'pdf' || format === 'djvu'
          ? '1'
          : format === 'fb2'
            ? 'fb2-p-0'
            : format === 'mobi'
              ? 'mobi-p-0'
              : '';
      const now = Date.now();

      let finalTitle = candidateTitle;
      let finalAuthor: string | null = null;
      if (format === 'mobi') {
        try {
          const meta = extractMobiMetadata(new Uint8Array(arrayBuffer));
          if (meta.title) finalTitle = meta.title;
          if (meta.author) finalAuthor = meta.author;
        } catch {}
      }

      const bookRecord: BookRecord = {
        id: hash,
        title: finalTitle,
        author: finalAuthor,
        format,
        file_path: destinationPath,
        cover_path: null,
        locator: initialLocator,
        progress_percentage: 0,
        total_items: 0,
        last_read_at: now,
        updated_at: now,
        file_size: file.size,
        file_hash: hash,
      };

      const addResult = await libraryStore.addBook(bookRecord);
      if (!addResult.success && addResult.isDuplicate) {
        duplicateNotice.value = bookRecord.title;
        return { success: false, isDuplicate: true, book: addResult.book };
      }

      try {
        const coverPath = await coverQueue.enqueue(bookRecord.id, bookRecord.format, arrayBuffer);
        if (coverPath) {
          bookRecord.cover_path = coverPath;
          await libraryStore.updateCover(bookRecord.id, coverPath);
        }
      } catch {}

      return { success: true, book: bookRecord };
    } finally {
      isScanning.value = false;
    }
  };

  /**
   * Imports a picked file entirely natively (stream copy + hash), so large books never pass
   * through the JS bridge as one huge Base64 string.
   */
  const importViaBridge = async (
    sourcePath: string,
    fileName: string,
    candidateTitle: string,
  ): Promise<{ status: 'imported' | 'duplicate' | 'skipped'; title?: string; bookId?: string }> => {
    const format = scannerService.determineFormat(fileName);
    if (!format) {
      return { status: 'skipped' };
    }

    const copy = await NativeReaderBridge.copyToAppStorage({
      uriOrPath: sourcePath,
      fileName,
      destDir: 'books',
    });

    const existingByHash = libraryStore.findDuplicate({ id: copy.hash });
    if (existingByHash) {
      if (existingByHash.file_path !== copy.relativePath) {
        try {
          await Filesystem.deleteFile({ path: copy.relativePath, directory: Directory.Data });
        } catch {}
      }
      return { status: 'duplicate', title: existingByHash.title, bookId: existingByHash.id };
    }

    const now = Date.now();
    const bookRecord: BookRecord = {
      id: copy.hash,
      title: candidateTitle,
      author: null,
      format,
      file_path: copy.relativePath,
      cover_path: null,
      locator:
        format === 'pdf' || format === 'djvu'
          ? '1'
          : format === 'fb2'
            ? 'fb2-p-0'
            : format === 'mobi'
              ? 'mobi-p-0'
              : '',
      progress_percentage: 0,
      total_items: 0,
      last_read_at: now,
      updated_at: now,
      file_size: copy.size,
      file_hash: copy.hash,
    };

    const addResult = await libraryStore.addBook(bookRecord);
    if (!addResult.success) {
      return { status: 'duplicate', title: candidateTitle, bookId: addResult.book?.id };
    }

    void (async () => {
      try {
        if (format === 'pdf') {
          try {
            const thumbnail = await NativeReaderBridge.generatePdfThumbnail({
              uriOrPath: copy.path,
              bookId: bookRecord.id,
              maxWidth: 360,
            });
            await libraryStore.updateCover(bookRecord.id, toWebViewUrl(thumbnail.path));
            return;
          } catch {
            // Encrypted or malformed PDF: try the JS extractor.
          }
        }
        const fileBytes = await fetchBookBytes(copy.path);
        if (format === 'mobi' && fileBytes && fileBytes.byteLength > 0) {
          try {
            const meta = extractMobiMetadata(fileBytes);
            if (meta.title && meta.title !== bookRecord.title) {
              bookRecord.title = meta.title;
              await SqliteService.getInstance().upsertBook(bookRecord);
            }
            if (meta.author && meta.author !== bookRecord.author) {
              bookRecord.author = meta.author;
              await SqliteService.getInstance().upsertBook(bookRecord);
            }
          } catch {}
        }
        const coverPath = await coverQueue.enqueue(
          bookRecord.id,
          bookRecord.format,
          fileBytes,
        );
        if (coverPath) {
          await libraryStore.updateCover(bookRecord.id, coverPath);
        }
      } catch {
        // A missing cover must never fail the import.
      }
    })();

    return { status: 'imported', bookId: bookRecord.id };
  };

  const importNativeFiles = async (
    files: Array<{ name: string; path?: string; data?: string; size?: number }>,
  ): Promise<{ importedCount: number; duplicates: string[]; failed: string[] }> => {
    isScanning.value = true;
    scanProgress.value = 0;
    let importedCount = 0;
    const duplicates: string[] = [];
    const failed: string[] = [];

    try {
      await libraryStore.loadBooks();

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const fileName = f.name;
        const candidateTitle = fileName.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');

        const existingByTitle = libraryStore.findDuplicate({
          title: candidateTitle,
          file_size: f.size,
        });
        if (existingByTitle) {
          duplicates.push(candidateTitle);
          scanProgress.value = Math.round(((i + 1) / files.length) * 100);
          continue;
        }

        if (f.path && isNativeReaderBridgeAvailable()) {
          try {
            const outcome = await importViaBridge(f.path, fileName, candidateTitle);
            if (outcome.status === 'imported') {
              importedCount++;
            } else if (outcome.status === 'duplicate') {
              duplicates.push(outcome.title ?? candidateTitle);
            }
          } catch (err) {
            console.warn(`[DeviceScanner] Native import failed for ${fileName}:`, err);
            failed.push(fileName);
          }
          scanProgress.value = Math.round(((i + 1) / files.length) * 100);
          continue;
        }

        let base64Data = f.data;
        if (!base64Data && f.path) {
          try {
            const readRes = await Filesystem.readFile({ path: f.path });
            base64Data = typeof readRes.data === 'string' ? readRes.data : '';
          } catch {}
        }

        if (!base64Data) {
          scanProgress.value = Math.round(((i + 1) / files.length) * 100);
          continue;
        }

        const fileSize = f.size || (base64Data ? Math.floor((base64Data.length * 3) / 4) : 0);
        const hash = await computeCanonicalBookId(fileName, fileSize);
        const existingByHash = libraryStore.findDuplicate({ id: hash });
        if (existingByHash) {
          duplicates.push(existingByHash.title);
          scanProgress.value = Math.round(((i + 1) / files.length) * 100);
          continue;
        }

        const format = scannerService.determineFormat(fileName);
        if (!format) {
          scanProgress.value = Math.round(((i + 1) / files.length) * 100);
          continue;
        }

        const destinationPath = `books/${hash}_${fileName}`;
        await Filesystem.writeFile({
          path: destinationPath,
          data: base64Data,
          directory: Directory.Data,
          recursive: true,
        });

        const initialLocator = format === 'pdf' ? '1' : format === 'fb2' ? 'fb2-p-0' : '';
        const now = Date.now();

        const bookRecord: BookRecord = {
          id: hash,
          title: candidateTitle,
          author: null,
          format,
          file_path: destinationPath,
          cover_path: null,
          locator: initialLocator,
          progress_percentage: 0,
          total_items: 0,
          last_read_at: now,
          updated_at: now,
          file_size: f.size || base64Data.length,
          file_hash: hash,
        };

        const addResult = await libraryStore.addBook(bookRecord);
        if (addResult.success) {
          importedCount++;
          coverQueue
            .enqueue(bookRecord.id, bookRecord.format, base64Data)
            .then((coverPath) => {
              if (coverPath) {
                libraryStore.updateCover(bookRecord.id, coverPath);
              }
            })
            .catch(() => {});
        } else if (addResult.isDuplicate) {
          duplicates.push(candidateTitle);
        }

        scanProgress.value = Math.round(((i + 1) / files.length) * 100);
      }

      return { importedCount, duplicates, failed };
    } finally {
      isScanning.value = false;
      scanProgress.value = 0;
    }
  };

  const importFromBlob = async (file: File): Promise<AddBookResult> => {
    return await importBook(file);
  };

  const clearDuplicateNotice = () => {
    duplicateNotice.value = null;
  };

  return {
    isScanning,
    scanProgress,
    scannedFiles,
    duplicateNotice,
    hasStoragePermissionError,
    scanDevice,
    importFiles,
    importBook,
    importFromBlob,
    importViaBridge,
    importNativeFiles,
    clearDuplicateNotice,
  };
}

import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import { bytesToBase64, prepareChatBookUpload } from '../../../app/services/backend/chatBookSource';
import type { BookFormat } from '../../../app/types';
import { mockFilesystem } from '../../mocks/capacitor-plugins';

const FB2 = '<FictionBook>text</FictionBook>';
const book = (format: BookFormat) => ({ format, file_path: `books/Книга.${format}` });
const setFile = (bytes: Uint8Array) =>
  mockFilesystem.readFile.mockResolvedValue({ data: bytesToBase64(bytes) });

describe('prepareChatBookUpload', () => {
  beforeEach(() => setFile(new TextEncoder().encode(FB2)));

  it('sends FB2 as octet-stream under an ASCII file name', async () => {
    await expect(prepareChatBookUpload(book('fb2'))).resolves.toEqual({
      fileName: 'book.fb2',
      contentType: 'application/octet-stream',
      base64: btoa(FB2),
    });
  });

  it('unpacks .fb2.zip', async () => {
    const zip = new JSZip();
    zip.file('inner.fb2', FB2);
    setFile(await zip.generateAsync({ type: 'uint8array' }));

    expect(atob((await prepareChatBookUpload(book('fb2'))).base64)).toBe(FB2);
  });

  it('rejects unsupported formats and files over the limit', async () => {
    await expect(prepareChatBookUpload(book('pdf'))).rejects.toMatchObject({
      reason: 'unsupportedFormat',
    });
    setFile(new Uint8Array(5 * 1024 * 1024 + 1));
    await expect(prepareChatBookUpload(book('epub'))).rejects.toMatchObject({
      reason: 'fileTooLarge',
    });
  });
});

import JSZip from 'jszip';

function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length > 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

/**
 * Raw bytes of the FB2 document: the .fb2 entry of a ZIP archive, or the input itself when it is
 * not an archive. Null when the archive has no .fb2 entry.
 */
export async function readFb2Archive(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (!isZip(bytes)) return bytes;
  const zip = await JSZip.loadAsync(bytes);
  const entry = Object.values(zip.files).find((file) => file.name.toLowerCase().endsWith('.fb2'));
  return entry ? await entry.async('uint8array') : null;
}

/** Decodes FB2 bytes with the encoding declared in the XML header (often windows-1251). */
export function decodeFb2Bytes(bytes: Uint8Array): string {
  const header = new TextDecoder('utf-8').decode(bytes.subarray(0, 200));
  const encoding = header.match(/encoding=["']([^"']+)["']/i)?.[1]?.toLowerCase();
  if (encoding && encoding !== 'utf-8' && encoding !== 'utf8') {
    try {
      return new TextDecoder(encoding).decode(bytes);
    } catch {
      // Unknown encoding name: read as UTF-8 below.
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

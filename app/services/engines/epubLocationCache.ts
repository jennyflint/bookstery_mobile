import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

function cachePath(identifier: string, byteLength: number): string {
  const name = identifier.replace(/[^A-Za-z0-9_-]+/g, '_').slice(-80);
  return `epub-locations/${name}_${byteLength}.json`;
}

/**
 * Page positions of an EPUB, saved between openings: finding them means reading every chapter,
 * which takes many seconds for a large book.
 */
export async function readCachedLocations(
  identifier: string,
  byteLength: number,
): Promise<string | null> {
  try {
    const { data } = await Filesystem.readFile({
      path: cachePath(identifier, byteLength),
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    return typeof data === 'string' && data.startsWith('["epubcfi(') ? data : null;
  } catch {
    return null;
  }
}

export async function writeCachedLocations(
  identifier: string,
  byteLength: number,
  locations: string,
): Promise<void> {
  try {
    await Filesystem.writeFile({
      path: cachePath(identifier, byteLength),
      data: locations,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  } catch (err: unknown) {
    console.warn('[epubLocationCache] Could not save the page positions:', err);
  }
}

import type { BookTextExcerpt } from '../../types';

/** Longest text sent for a chapter summary (about 8-10k tokens of Cyrillic text). */
export const MAX_RECAP_CHARS = 24_000;

/** Shorter chapters (title pages, epigraphs) are joined with the ones before them. */
export const MIN_RECAP_CHARS = 1_000;

/** Pages before the current one that stand for a chapter in formats without chapters. */
export const MAX_RECAP_PAGES = 10;

/** Paragraphs taken as visible when the layout is not measurable. */
const FALLBACK_VISIBLE_BLOCKS = 5;

const SKIPPED_TAGS = new Set(['head', 'script', 'style', 'noscript', 'template']);
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure',
  'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p',
  'pre', 'section', 'table', 'td', 'th', 'tr', 'ul',
]);

function appendText(node: Node, parts: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    parts.push((node.textContent ?? '').replace(/\s+/g, ' '));
    return;
  }
  const tag = node.nodeType === Node.ELEMENT_NODE ? (node as Element).localName.toLowerCase() : '';
  if (SKIPPED_TAGS.has(tag)) return;
  const isBlock = BLOCK_TAGS.has(tag) || tag === 'br';
  if (isBlock) parts.push('\n');
  node.childNodes.forEach((child) => appendText(child, parts));
  if (isBlock) parts.push('\n');
}

/** Text of a node with one line per block, so that neighbouring paragraphs do not merge. */
export function extractBlockText(root: Node): string {
  const parts: string[] = [];
  appendText(root, parts);
  return parts
    .join('')
    .replace(/ {2,}/g, ' ')
    .replace(/ *\n[ \n]*/g, '\n')
    .trim();
}

export function joinBlocks(blocks: Element[]): string {
  return blocks
    .map((block) => extractBlockText(block))
    .filter(Boolean)
    .join('\n');
}

/** Text of the blocks inside the viewport of a scroll container. */
export function getVisibleBlocksText(
  scrollContainer: HTMLElement,
  blocks: HTMLElement[],
  currentIndex: number,
): string {
  const viewport = scrollContainer.getBoundingClientRect();
  const visible =
    viewport.height > 0
      ? blocks.filter((block) => {
          const rect = block.getBoundingClientRect();
          return rect.bottom > viewport.top && rect.top < viewport.bottom;
        })
      : blocks.slice(currentIndex, currentIndex + FALLBACK_VISIBLE_BLOCKS);
  return joinBlocks(visible);
}

/** Keeps the end of a long text: it is the closest to the reading position. */
function keepTail(text: string): string {
  if (text.length <= MAX_RECAP_CHARS) return text;
  return text.slice(-MAX_RECAP_CHARS).replace(/^\S*\s+/, '');
}

/**
 * The previous chapter, for a reminder of what was read. `previousChapters` goes from the nearest
 * chapter back to the start of the book. When all of them together are too short (the reader is
 * in the first chapter), the part of the current chapter that was already read is added.
 */
export async function buildChapterRecap(
  previousChapters: Iterable<BookTextExcerpt> | AsyncIterable<BookTextExcerpt>,
  readSoFar: () => BookTextExcerpt,
): Promise<BookTextExcerpt | null> {
  const parts: string[] = [];
  let title: string | null = null;
  let length = 0;

  for await (const chapter of previousChapters) {
    const text = chapter.text.trim();
    if (!text) continue;
    title ??= chapter.title;
    parts.unshift(text);
    length += text.length;
    if (length >= MIN_RECAP_CHARS) break;
  }

  if (length < MIN_RECAP_CHARS) {
    const current = readSoFar();
    const text = current.text.trim();
    if (text) {
      title = current.title ?? title;
      parts.push(text);
    }
  }

  return parts.length > 0 ? { title, text: keepTail(parts.join('\n\n')) } : null;
}

/** The pages before the current one; on the first page, that page itself. */
export async function buildPagesRecap(
  currentPage: number,
  readPage: (page: number) => Promise<string>,
): Promise<BookTextExcerpt | null> {
  const parts: string[] = [];
  let firstPage = currentPage;
  let length = 0;

  const lowestPage = Math.max(1, currentPage - MAX_RECAP_PAGES);
  for (let page = currentPage - 1; page >= lowestPage && length < MAX_RECAP_CHARS; page--) {
    const text = (await readPage(page)).trim();
    if (!text) continue;
    parts.unshift(text);
    length += text.length;
    firstPage = page;
  }

  if (parts.length === 0) {
    const text = (await readPage(currentPage)).trim();
    return text ? { title: `p. ${currentPage}`, text: keepTail(text) } : null;
  }
  return { title: `pp. ${firstPage}-${currentPage - 1}`, text: keepTail(parts.join('\n\n')) };
}

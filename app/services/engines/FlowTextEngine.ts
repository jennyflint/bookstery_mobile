import { BaseEngine } from './BaseEngine';
import { buildChapterRecap, getVisibleBlocksText, joinBlocks } from './bookText';
import { findSpokenBlock } from './spokenText';
import { createRangeFromOffsets } from '../../utils/highlightRenderer';
import type {
  BookFormat,
  BookTextExcerpt,
  HighlightRecord,
  ReaderLocation,
  ZoomableContainerElement,
} from '../../types';

interface HighlightPalette {
  bg: string;
  border: string;
}

const DEFAULT_PALETTE: HighlightPalette = { bg: '#C8E695', border: '#3E5725' };
const HIGHLIGHT_PALETTES: Record<string, HighlightPalette> = {
  yellow: { bg: '#FEF08A', border: '#CA8A04' },
  green: DEFAULT_PALETTE,
  pink: { bg: '#FBCFE8', border: '#DB2777' },
  blue: { bg: '#BAE6FD', border: '#0284C7' },
  purple: { bg: '#E9D5FF', border: '#9333EA' },
};

const TTS_ACTIVE_CLASS = 'tts-active-span';
/** Free space above a block that was navigated to. */
const BLOCK_TOP_GAP = 16;

/**
 * Base of the engines that show the whole book as one scrollable column (FB2, MOBI).
 * A subclass builds the article and registers its text blocks; the position in the book is the
 * id of a block (`<format>-p-<number>`).
 */
export abstract class FlowTextEngine extends BaseEngine {
  protected abstract readonly format: BookFormat;

  /** Text blocks in reading order. */
  protected blocks: HTMLElement[] = [];
  protected currentBlockIndex: number = 0;
  protected scrollContainer: HTMLElement | null = null;
  protected currentFontSize: number = 18;
  protected currentLineHeight: number = 1.6;

  /** Text blocks together with the chapter headings that are not blocks themselves. */
  private readingElements: HTMLElement[] = [];
  private savedNumbers: number[][] = [];
  private blocksById: Map<string, HTMLElement> = new Map();
  private scrollFrame: number | null = null;
  private lastEmitted: ReaderLocation | null = null;
  /** Index in `readingElements` of the block that is being read aloud. */
  private ttsIndex: number | null = null;

  /** Title of the chapter that holds the block. */
  protected abstract chapterTitleAt(index: number): string | null;
  /** Index of the first block of the chapter that holds the given block. */
  protected abstract chapterStart(index: number): number;

  // --- Rendering -------------------------------------------------------------------------------

  protected resetDocument(container: HTMLElement): void {
    this.container = container;
    container.innerHTML = '';
    this.blocks = [];
    this.readingElements = [];
    this.savedNumbers = [];
    this.blocksById = new Map();
    this.currentBlockIndex = 0;
    this.lastEmitted = null;
    this.ttsIndex = null;
  }

  protected createArticle(): HTMLElement {
    const article = document.createElement('article');
    article.className = `${this.format}-content max-w-2xl mx-auto space-y-4`;
    article.style.fontSize = `${this.currentFontSize}px`;
    article.style.lineHeight = `${this.currentLineHeight}`;
    return article;
  }

  /**
   * Adds a text block. `savedNumbers` are the block numbers that stored positions, highlights and
   * notes may already use for this text; a block that never had a number gets a new one.
   */
  protected registerBlock(element: HTMLElement, savedNumbers: number[]): void {
    this.blocks.push(element);
    this.savedNumbers.push(savedNumbers);
    this.readingElements.push(element);
  }

  protected registerHeading(element: HTMLElement): void {
    this.readingElements.push(element);
  }

  /** Makes additional stored numbers lead to the last registered block. */
  protected addNumbersToLastBlock(numbers: number[]): void {
    this.savedNumbers[this.savedNumbers.length - 1]?.push(...numbers);
  }

  private blockId(blockNumber: number): string {
    return `${this.format}-p-${blockNumber}`;
  }

  /** Assigns the block ids and shows the article. `savedTotal`: how many numbers are taken. */
  protected mountArticle(article: HTMLElement, savedTotal: number): void {
    if (!this.container) return;

    let nextNumber = savedTotal;
    this.blocks.forEach((block, index) => {
      const numbers = this.savedNumbers[index] ?? [];
      const id = this.blockId(numbers[0] ?? nextNumber++);
      block.id = id;
      block.dataset.blockId = id;
      this.blocksById.set(id, block);
      numbers.slice(1).forEach((alias) => this.blocksById.set(this.blockId(alias), block));
    });
    this.savedNumbers = [];

    const wrapper = document.createElement('div');
    wrapper.className = `${this.format}-document-wrapper relative h-full w-full overflow-y-auto px-6 py-8 select-text`;
    wrapper.appendChild(article);
    this.scrollContainer = wrapper;
    this.container.appendChild(wrapper);

    (this.container as unknown as ZoomableContainerElement).__readerGetScrollContainer = () =>
      this.scrollContainer;
    wrapper.addEventListener('scroll', this.handleScroll, { passive: true });

    this.updateLocation();
    this.restoreHighlights();
  }

  // --- Highlights ------------------------------------------------------------------------------

  override setHighlights(
    highlights: HighlightRecord[],
    onHighlightClick?: (highlight: HighlightRecord) => void,
  ): void {
    super.setHighlights(highlights, onHighlightClick);
    this.restoreHighlights();
  }

  private restoreHighlights(): void {
    if (!this.container || this.blocks.length === 0) return;

    this.container.querySelectorAll('.bookstery-hl').forEach((mark) => {
      const parent = mark.parentNode;
      if (parent) {
        mark.replaceWith(...Array.from(mark.childNodes));
        parent.normalize();
      }
    });

    for (const highlight of this.highlights) {
      if (highlight.format !== this.format) continue;
      const text = highlight.selected_text.trim();
      if (!text && highlight.startOffset === undefined) continue;

      const block =
        this.findBlock(highlight.blockId) ??
        (highlight.blockId ? null : this.findBlock(highlight.locator));
      for (const candidate of block ? [block] : this.blocks) {
        if (this.markHighlight(candidate, highlight, text)) break;
      }
    }
  }

  private findBlock(id: string | null | undefined): HTMLElement | null {
    return (id && this.blocksById.get(id)) || null;
  }

  private markHighlight(block: HTMLElement, highlight: HighlightRecord, text: string): boolean {
    if (highlight.startOffset !== undefined && highlight.endOffset !== undefined) {
      const range = createRangeFromOffsets(block, highlight.startOffset, highlight.endOffset);
      if (range?.toString().trim() && this.wrapRange(range, highlight)) {
        return true;
      }
    }
    if (!text || !(block.textContent ?? '').includes(text)) return false;

    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = (node.textContent ?? '').indexOf(text);
      if (start === -1) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      this.wrapRange(range, highlight);
      break;
    }
    return true;
  }

  private wrapRange(range: Range, highlight: HighlightRecord): boolean {
    const palette = HIGHLIGHT_PALETTES[highlight.color] ?? DEFAULT_PALETTE;
    const mark = document.createElement('mark');
    mark.className = `bookstery-hl hl-${highlight.color} cursor-pointer rounded-xs px-0.5 select-text transition-colors`;
    mark.dataset.highlightId = highlight.id;
    mark.style.backgroundColor = palette.bg;
    mark.style.borderBottom = `2px solid ${palette.border}`;
    mark.style.color = 'inherit';
    mark.addEventListener('click', (event) => {
      event.stopPropagation();
      this.onHighlightClickCallback?.(highlight);
    });

    try {
      // Works for a selection that crosses inline tags too, unlike surroundContents().
      mark.appendChild(range.extractContents());
      range.insertNode(mark);
      return true;
    } catch {
      return false;
    }
  }

  // --- Position --------------------------------------------------------------------------------

  private readonly handleScroll = (): void => {
    if (this.scrollFrame !== null) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = null;
      this.updateLocation();
    });
  };

  private viewportHeight(): number {
    return this.scrollContainer?.clientHeight || window.innerHeight || 600;
  }

  private maxScroll(): number {
    return Math.max(0, (this.scrollContainer?.scrollHeight ?? 0) - this.viewportHeight());
  }

  private calculateTotalPages(): number {
    if (!this.scrollContainer || this.blocks.length === 0) return 1;
    const viewport = this.viewportHeight();
    const { scrollHeight } = this.scrollContainer;
    if (scrollHeight > viewport) {
      return Math.max(1, Math.ceil(scrollHeight / viewport));
    }
    // The layout cannot be measured: about 5 paragraphs per page.
    return Math.max(1, Math.ceil(this.blocks.length / 5));
  }

  /** First block that starts at or below the given offset, or the last block of the book. */
  private findBlockIndexAt(top: number): number {
    let low = 0;
    let high = this.blocks.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.blocks[middle]?.offsetTop ?? 0) >= top) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    return low;
  }

  private updateLocation(): void {
    if (!this.scrollContainer || this.blocks.length === 0) return;

    const { scrollTop } = this.scrollContainer;
    if ((this.blocks[this.blocks.length - 1]?.offsetTop ?? 0) > 0) {
      this.currentBlockIndex = this.findBlockIndexAt(scrollTop);
    }

    const maxScroll = this.maxScroll();
    let ratio = 0;
    if (maxScroll > 0) {
      ratio = scrollTop / maxScroll;
    } else if (this.blocks.length > 1) {
      ratio = this.currentBlockIndex / (this.blocks.length - 1);
    }
    ratio = Math.min(1, Math.max(0, ratio));

    const totalPages = this.calculateTotalPages();
    this.location = {
      locator: this.blocks[this.currentBlockIndex]?.id ?? this.blockId(this.currentBlockIndex),
      progressPercentage: Number((ratio * 100).toFixed(2)),
      currentPage: Math.round(ratio * (totalPages - 1)) + 1,
      totalPages,
      chapterTitle: this.chapterTitleAt(this.currentBlockIndex),
    };

    const last = this.lastEmitted;
    if (
      last?.locator !== this.location.locator ||
      last.progressPercentage !== this.location.progressPercentage ||
      last.totalPages !== this.location.totalPages
    ) {
      this.lastEmitted = this.location;
      this.onLocationChange?.(this.location);
    }
  }

  override getCurrentLocation(): ReaderLocation {
    return {
      ...this.location,
      currentPage: this.location.currentPage || 1,
      totalPages: this.location.totalPages || this.calculateTotalPages(),
    };
  }

  // --- Navigation ------------------------------------------------------------------------------

  private jumpTo(top: number, blockIndex: number): void {
    if (!this.scrollContainer) return;
    this.scrollContainer.scrollTop = Math.max(0, top);
    // Used when the layout cannot be measured; otherwise the scroll position decides.
    this.currentBlockIndex = Math.min(Math.max(0, blockIndex), this.blocks.length - 1);
    this.updateLocation();
  }

  private jumpToBlock(block: HTMLElement): void {
    this.jumpTo(block.offsetTop - BLOCK_TOP_GAP, this.blocks.indexOf(block));
  }

  async goTo(locator: string): Promise<void> {
    if (!this.scrollContainer || !locator || this.blocks.length === 0) return;

    const block = this.findBlock(locator);
    if (block) {
      this.jumpToBlock(block);
      return;
    }

    // Otherwise a page number ("5") or a percentage ("50%").
    const value = parseFloat(locator);
    if (Number.isNaN(value)) return;
    const totalPages = this.calculateTotalPages();
    const ratio = locator.endsWith('%')
      ? value / 100
      : (Math.round(value) - 1) / Math.max(1, totalPages - 1);
    const position = Math.min(1, Math.max(0, ratio));
    const blockIndex = Math.round(position * (this.blocks.length - 1));
    const maxScroll = this.maxScroll();
    this.jumpTo(
      maxScroll > 0
        ? position * maxScroll
        : (this.blocks[blockIndex]?.offsetTop ?? 0) - BLOCK_TOP_GAP,
      blockIndex,
    );
  }

  override async goToHighlight(highlight: HighlightRecord): Promise<void> {
    const { scrollContainer } = this;
    if (!scrollContainer) return;

    // Prefer the rendered highlight mark, then the source block, then the stored locator.
    const target =
      scrollContainer.querySelector<HTMLElement>(
        `[data-highlight-id="${CSS.escape(highlight.id)}"]`,
      ) ?? this.findBlock(highlight.blockId);
    if (!target) {
      await super.goToHighlight(highlight);
      return;
    }

    const offset =
      target.getBoundingClientRect().top -
      scrollContainer.getBoundingClientRect().top +
      scrollContainer.scrollTop;
    this.jumpTo(
      offset - this.viewportHeight() / 3,
      this.blocks.findIndex((block) => block.contains(target)),
    );
  }

  private turnPage(direction: 1 | -1): void {
    if (!this.scrollContainer) return;
    this.scrollContainer.scrollTo({
      top: Math.max(0, this.scrollContainer.scrollTop + direction * this.viewportHeight() * 0.9),
      behavior: 'smooth',
    });
  }

  async next(): Promise<void> {
    this.turnPage(1);
  }

  async prev(): Promise<void> {
    this.turnPage(-1);
  }

  // --- Appearance ------------------------------------------------------------------------------

  applyTheme(colors: { bg: string; text: string }): void {
    if (this.scrollContainer) {
      this.scrollContainer.style.backgroundColor = colors.bg;
      this.scrollContainer.style.color = colors.text;
    }
  }

  override setFontSize(size: number): void {
    this.currentFontSize = Math.min(Math.max(Math.round(size), 12), 36);
    if (!this.scrollContainer) return;

    const block = this.blocks[this.currentBlockIndex];
    this.scrollContainer.style.fontSize = `${this.currentFontSize}px`;
    const article = this.scrollContainer.querySelector('article');
    if (article) {
      article.style.fontSize = `${this.currentFontSize}px`;
    }
    // The text above got longer or shorter: stay at the same paragraph.
    if (block && this.scrollContainer.scrollTop > 0) {
      this.jumpToBlock(block);
    }
  }

  // --- Book text -------------------------------------------------------------------------------

  readonly readsToBookEnd = true;

  /** Text to read aloud: from the reading position to the end of the book. */
  getCurrentPageText(): string {
    const current = this.blocks[this.currentBlockIndex];
    if (!this.scrollContainer || !current) return '';

    let start = this.readingElements.indexOf(current);
    // Include the heading of the chapter when it is still on the screen.
    while (start > 0) {
      const previous = this.readingElements[start - 1];
      if (
        !previous ||
        this.blocksById.has(previous.id) ||
        previous.offsetTop < this.scrollContainer.scrollTop
      ) {
        break;
      }
      start--;
    }
    this.ttsIndex = start;
    return joinBlocks(this.readingElements.slice(start));
  }

  getVisibleText(): string {
    if (!this.scrollContainer) return '';
    return getVisibleBlocksText(this.scrollContainer, this.blocks, this.currentBlockIndex);
  }

  async getRecapText(): Promise<BookTextExcerpt | null> {
    if (!this.blocks[this.currentBlockIndex]) return null;
    const start = this.chapterStart(this.currentBlockIndex);
    return buildChapterRecap(this.chaptersBefore(start), () =>
      this.chapterExcerpt(start, this.currentBlockIndex + 1),
    );
  }

  private chapterExcerpt(start: number, end: number): BookTextExcerpt {
    return { title: this.chapterTitleAt(start), text: joinBlocks(this.blocks.slice(start, end)) };
  }

  /** Chapters that end before the given block, the nearest first. */
  private *chaptersBefore(end: number): Generator<BookTextExcerpt> {
    while (end > 0) {
      const start = this.chapterStart(end - 1);
      yield this.chapterExcerpt(start, end);
      end = start;
    }
  }

  // --- Reading aloud ---------------------------------------------------------------------------

  highlightTtsSentence(sentenceText: string, _sentenceIndex: number): void {
    this.clearTtsHighlight();
    const current = this.blocks[this.currentBlockIndex];
    if (!this.scrollContainer || !current) return;

    const from = this.ttsIndex ?? this.readingElements.indexOf(current);
    const index = findSpokenBlock(this.readingElements, sentenceText, from);
    const element = index === null ? null : this.readingElements[index];
    if (!element) return;
    this.ttsIndex = index;
    element.classList.add(TTS_ACTIVE_CLASS);
    element.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  clearTtsHighlight(): void {
    this.scrollContainer
      ?.querySelectorAll(`.${TTS_ACTIVE_CLASS}`)
      .forEach((element) => element.classList.remove(TTS_ACTIVE_CLASS));
  }

  override destroy(): void {
    if (this.scrollFrame !== null) {
      cancelAnimationFrame(this.scrollFrame);
      this.scrollFrame = null;
    }
    this.scrollContainer?.removeEventListener('scroll', this.handleScroll);
    this.scrollContainer = null;
    this.blocks = [];
    this.readingElements = [];
    this.blocksById.clear();
    if (this.container) {
      delete (this.container as unknown as ZoomableContainerElement).__readerGetScrollContainer;
    }
    super.destroy();
  }
}

import ePub from 'epubjs';
import type { Book, Rendition, Location, Contents } from 'epubjs';
import { BaseEngine } from './BaseEngine';
import { buildChapterRecap, extractBlockText } from './bookText';
import {
  INLINE_NOTE_CLASS,
  findInlineNoteId,
  getHighlightNoteText,
  renderInlineNotes,
} from './inlineNotes';
import type { InlineNoteAnchor } from './inlineNotes';
import { readCachedLocations, writeCachedLocations } from './epubLocationCache';
import { findSpokenBlock } from './spokenText';
import {
  SELECTION_SETTLE_MS,
  extractContextSentence,
  getWindowSelectionText,
  markSelectionActivity,
  shouldIgnoreReaderTap,
} from '../selection/SelectionGuard';
import type {
  BookTextExcerpt,
  EnginePageTapDetail,
  EngineSelectionDetail,
  HighlightRecord,
  ReaderLocation,
  ReaderPaginationMode,
  ZoomableContainerElement,
} from '../../types';

/** Characters in one page position. */
const LOCATION_CHARS = 1024;
/** Pause between chapters while page positions are being found, so that the app stays responsive. */
const LOCATION_PAUSE_MS = 25;

/** Longest wait for epubjs to report the new position after a page turn. */
const RELOCATION_TIMEOUT_MS = 400;

const TEXT_BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th, dt, dd, div';

export class EpubEngine extends BaseEngine {
  protected override paginationMode: ReaderPaginationMode = 'scroll';
  private book: Book | null = null;
  private rendition: Rendition | null = null;
  private currentCfi: string = '';
  private currentPercentage: number = 0;
  private currentPage: number = 1;
  private totalPages: number = 1;
  private currentChapterTitle: string | null = null;
  private currentColors: { bg: string; text: string } | null = null;
  private currentFontSize: number = 18;
  private currentLineHeight: number = 1.6;
  public onIframeReady?: (iframe: HTMLIFrameElement) => void;
  public onSelectionChange?: (detail: EngineSelectionDetail) => void;
  public onPageTap?: (detail: EnginePageTapDetail) => void;
  public onCenterTap?: () => void;
  /** Colour of every highlight mark added to the rendition, by CFI. */
  private renderedHighlightColors = new Map<string, string>();
  /** True once the page positions of the whole book are known. */
  private hasLocations: boolean = false;
  /** Block that is being read aloud. */
  private ttsBlock: HTMLElement | null = null;
  /** Scroll mode: spine index of the section that is being read aloud to its end. */
  private ttsSection: number | null = null;
  private onRelocated: (() => void) | null = null;

  override setHighlights(
    highlights: HighlightRecord[],
    onHighlightClick?: (highlight: HighlightRecord) => void,
  ): void {
    super.setHighlights(highlights, onHighlightClick);
    this.restoreHighlights();
  }

  private restoreHighlights(): void {
    if (!this.rendition || !this.rendition.annotations) {
      return;
    }

    const wanted = new Map<string, HighlightRecord>();
    for (const hl of this.highlights) {
      if (hl.format === 'epub' && hl.locator) {
        wanted.set(hl.locator, hl);
      }
    }

    // Drop marks of deleted or recoloured highlights, so they are never drawn twice.
    for (const [cfi, color] of this.renderedHighlightColors) {
      if (wanted.get(cfi)?.color === color) continue;
      try {
        this.rendition.annotations.remove(cfi, 'highlight');
      } catch {}
      this.renderedHighlightColors.delete(cfi);
    }

    for (const [cfi, hl] of wanted) {
      if (this.renderedHighlightColors.has(cfi)) continue;
      const id = hl.id;
      try {
        this.rendition.annotations.add(
          'highlight',
          cfi,
          {},
          () => {
            const current = this.highlights.find((h) => h.id === id);
            if (current) this.onHighlightClickCallback?.(current);
          },
          'hl-' + hl.color,
        );
        this.renderedHighlightColors.set(cfi, hl.color);
      } catch {}
    }

    this.syncInlineNotes();
  }

  /** Shows highlight notes inside the rendered chapters (the EPUB file itself is never changed). */
  private syncInlineNotes(): void {
    let changed = false;
    for (const contents of this.getContentsList()) {
      const doc = contents.document;
      if (!doc?.body) continue;
      const base = (contents as unknown as { cfiBase?: string }).cfiBase;
      const prefix = base ? `epubcfi(${base}!` : null;

      const anchors: InlineNoteAnchor[] = [];
      for (const hl of this.highlights) {
        if (hl.format !== 'epub' || !hl.locator || !getHighlightNoteText(hl)) continue;
        // A CFI of another spine item would resolve to a wrong place in this document.
        if (!prefix || !hl.locator.startsWith(prefix)) continue;
        try {
          const range = contents.range(hl.locator);
          if (range) anchors.push({ highlight: hl, range });
        } catch {}
      }

      const hadNotes = doc.querySelector(`.${INLINE_NOTE_CLASS}`) !== null;
      if (!hadNotes && anchors.length === 0) continue;
      renderInlineNotes(doc, anchors);
      changed = true;
    }

    if (changed) this.refreshHighlightMarks();
  }

  /** Re-measures highlight marks after the chapter layout changed (e.g. notes were added). */
  private refreshHighlightMarks(): void {
    const views = this.rendition?.views() as unknown as
      | { forEach?: (cb: (view: { pane?: { render: () => void } }) => void) => void }
      | undefined;
    try {
      views?.forEach?.((view) => view.pane?.render());
    } catch {}
  }

  /** Returns the rendered epubjs contents (one per visible iframe). */
  private getContentsList(): Contents[] {
    if (!this.rendition) return [];
    try {
      const raw = (this.rendition as unknown as { getContents?: () => Contents[] | Contents }).getContents?.();
      if (!raw) return [];
      return Array.isArray(raw) ? raw : [raw];
    } catch {
      return [];
    }
  }

  /** Offset of the iframe hosting `contents` relative to the top-level viewport. */
  private getFrameOffset(contents: Contents): { left: number; top: number } {
    try {
      const frame = contents.window?.frameElement as HTMLElement | null;
      if (frame) {
        const rect = frame.getBoundingClientRect();
        return { left: rect.left, top: rect.top };
      }
    } catch {
      // Detached iframe.
    }
    return { left: 0, top: 0 };
  }

  /**
   * Reads the current native selection inside an EPUB iframe and reports it to the
   * reader through `onSelectionChange`. Empty selections are ignored on purpose:
   * selection state is sticky and only cleared explicitly by the reader.
   */
  private emitSelectionFromContents(contents: Contents, knownCfiRange?: string): void {
    const win = contents.window;
    const sel = win?.getSelection();
    const text = sel ? sel.toString().trim() : '';
    if (!sel || !text) return;

    markSelectionActivity();

    let cfiRange = knownCfiRange ?? '';
    let contextSentence: string | undefined;
    let rect: EngineSelectionDetail['rect'];
    try {
      if (sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (!cfiRange) {
          cfiRange = contents.cfiFromRange(range);
        }
        contextSentence = extractContextSentence(range, text);
        const r = range.getBoundingClientRect();
        const offset = this.getFrameOffset(contents);
        rect = {
          x: Math.round(offset.left + r.left + r.width / 2),
          y: Math.round(offset.top + r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      }
    } catch {
      // CFI / geometry are optional: the text alone is enough to show the selection bar.
    }

    this.onSelectionChange?.({
      text,
      locator: cfiRange || undefined,
      contextSentence,
      rect,
    });
  }

  /** Wires iframe content hooks and rendition events (used on init and on flow change). */
  private attachRenditionListeners(): void {
    if (!this.rendition) return;

    this.rendition.hooks.content.register((contents: Contents) => {
      const doc = contents?.document;
      const win = contents?.window;
      if (!doc || !win) return;

      if (doc.body) {
        doc.body.style.userSelect = 'text';
        doc.body.style.webkitUserSelect = 'text';
      }

      // Ensure CSS inside the iframe permits native text selection.
      try {
        void contents.addStylesheetRules(
          {
            'body, p, div, span, a, li': {
              '-webkit-user-select': 'text !important',
              'user-select': 'text !important',
            },
          },
          'bookstery-selection',
        );
      } catch {
        // Stylesheet injection is best-effort.
      }

      const iframe = win.frameElement as HTMLIFrameElement | null;
      if (iframe && this.onIframeReady) {
        this.onIframeReady(iframe);
      }

      this.injectFontSizeToDoc(doc, this.currentFontSize);

      // Pinch/pan/double-tap zoom: iframe touches must reach the viewport's gesture controller.
      if (iframe) {
        doc.documentElement.style.touchAction = this.paginationMode === 'scroll' ? 'pan-y' : 'pan-x pan-y';
        (this.container as ZoomableContainerElement | null)?.__readerBindTouchSource?.(doc, iframe);
      }

      // Horizontal swipe gesture detection for paginated mode inside EPUB iframe
      let touchStartX = 0;
      let touchStartY = 0;
      let touchStartTime = 0;
      let isMultiTouch = false;

      doc.addEventListener(
        'touchstart',
        (e: TouchEvent) => {
          if (e.touches.length > 1) {
            isMultiTouch = true;
            return;
          }
          if (e.touches.length === 1 && e.touches[0]) {
            isMultiTouch = false;
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            touchStartTime = Date.now();
          }
        },
        { passive: true },
      );

      doc.addEventListener(
        'touchend',
        (e: TouchEvent) => {
          if (isMultiTouch || e.touches.length > 0) {
            return;
          }

          if (this.paginationMode === 'scroll') {
            return;
          }

          if (shouldIgnoreReaderTap(win) || getWindowSelectionText(win).length > 0) {
            return;
          }

          // Ignore swipe if viewport is zoomed in
          const viewport = this.container?.closest?.('[data-testid="reader-viewport"]');
          if (viewport) {
            const scaleAttr = viewport.getAttribute('data-scale');
            if (scaleAttr && parseFloat(scaleAttr) > 1.05) {
              return;
            }
          }

          if (e.changedTouches.length === 1 && e.changedTouches[0]) {
            const touch = e.changedTouches[0];
            const deltaX = touch.clientX - touchStartX;
            const deltaY = touch.clientY - touchStartY;
            const elapsed = Date.now() - touchStartTime;

            if (
              elapsed <= 500 &&
              Math.abs(deltaX) > 45 &&
              Math.abs(deltaX) > Math.abs(deltaY) * 1.5
            ) {
              if (deltaX < 0) {
                void this.next();
              } else {
                void this.prev();
              }
            }
          }
        },
        { passive: true },
      );

      // Primary selection trigger: the iframe's own `selectionchange` (never bubbles to the parent).
      let debounceTimer: ReturnType<typeof setTimeout> | null = null;
      doc.addEventListener('selectionchange', () => {
        if (getWindowSelectionText(win).length > 0) {
          markSelectionActivity();
        }
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          this.emitSelectionFromContents(contents);
        }, SELECTION_SETTLE_MS);
      });

      // Refresh the tap lock when a gesture ends with text still selected.
      const onGestureEnd = (): void => {
        if (getWindowSelectionText(win).length > 0) {
          markSelectionActivity();
        }
      };
      doc.addEventListener('mouseup', onGestureEnd, true);
      doc.addEventListener('touchend', onGestureEnd, true);

      // Keyboard navigation fallback for volume & page keys inside EPUB iframe
      doc.addEventListener('keydown', (e: KeyboardEvent) => {
        if (
          [
            'AudioVolumeDown',
            'VolumeDown',
            'AudioVolumeUp',
            'VolumeUp',
            'PageDown',
            'PageUp',
          ].includes(e.key)
        ) {
          if (typeof window !== 'undefined') {
            const forwarded = new KeyboardEvent('keydown', {
              key: e.key,
              code: e.code,
              bubbles: true,
              cancelable: true,
            });
            window.dispatchEvent(forwarded);
            if (forwarded.defaultPrevented) {
              e.preventDefault();
            }
          }
        }
      });

      doc.addEventListener('click', (event: MouseEvent) => {
        // Lifting the finger after selecting text must never toggle UI or dismiss the selection.
        if (shouldIgnoreReaderTap(win)) {
          return;
        }
        const noteId = findInlineNoteId(event.target);
        if (noteId) {
          const highlight = this.highlights.find((h) => h.id === noteId);
          if (highlight) {
            event.stopPropagation();
            this.onHighlightClickCallback?.(highlight);
            return;
          }
        }
        const target = event.target as Element | null;
        if (target?.closest?.('a[href]')) {
          return;
        }
        const offset = this.getFrameOffset(contents);
        const clientX = event.clientX + offset.left;
        const width = window.innerWidth;
        const isCenter = clientX > width * 0.2 && clientX < width * 0.8;

        if (this.onPageTap) {
          this.onPageTap({ clientX, isCenter });
        } else if (isCenter) {
          this.onCenterTap?.();
        }
      });
    });

    // Secondary selection trigger: epubjs' own debounced `selected` event.
    this.rendition.on('selected', (cfiRange: string, contents: Contents) => {
      if (contents) {
        this.emitSelectionFromContents(contents, cfiRange);
      }
    });

    this.rendition.on('relocated', (location: Location) => {
      this.clearSelection();
      this.updatePaginationFromLocation(location);
      this.onRelocated?.();
    });

    this.rendition.on('attached', () => this.applyScrollContainerStyles());

    this.rendition.on('rendered', () => {
      this.applyScrollContainerStyles();
      this.restoreHighlights();
      if (this.rendition?.themes?.fontSize) {
        try {
          this.rendition.themes.fontSize(`${this.currentFontSize}px`);
        } catch {}
      }
      this.injectFontSizeStyles(this.currentFontSize);
    });
  }

  private isValidEpubLocator(locator?: string): boolean {
    if (!locator || typeof locator !== 'string') return false;
    const trimmed = locator.trim();
    if (!trimmed) return false;
    // Pure numeric strings (e.g. from PDF page numbers) or FB2 paragraph IDs are invalid for EPUB
    if (/^\d+$/.test(trimmed) || trimmed.startsWith('fb2-p-')) {
      return false;
    }
    return true;
  }

  private updatePaginationFromLocation(location?: Location): void {
    if (location?.start?.cfi) {
      this.currentCfi = location.start.cfi;
    }

    if (location?.start?.href && this.book?.navigation) {
      try {
        const navItem = this.book.navigation.get(location.start.href);
        if (navItem && navItem.label) {
          this.currentChapterTitle = navItem.label.trim();
        }
      } catch {}
    }

    const totalLocations = this.hasLocations ? this.book?.locations?.length?.() || 0 : 0;
    const sectionCount = (this.book?.spine as unknown as { length?: number } | undefined)?.length;
    const sectionIndex = location?.start?.index;

    if (totalLocations > 0 && this.currentCfi) {
      const locIndex = (this.book?.locations?.locationFromCfi(this.currentCfi) as unknown) as number;
      this.totalPages = totalLocations;
      this.currentPage = typeof locIndex === 'number' && locIndex >= 0 ? Math.min(totalLocations, locIndex + 1) : 1;
      const pct = this.book?.locations?.percentageFromCfi(this.currentCfi) ?? 0;
      this.currentPercentage = Number((Math.min(1, Math.max(0, pct)) * 100).toFixed(2));
    } else if (typeof sectionIndex === 'number' && sectionCount) {
      // The pages are not counted yet: use chapters, never a position inside one chapter.
      const { page = 1, total = 1 } = location?.start?.displayed ?? {};
      const inSection = total > 0 ? Math.max(0, page - 1) / total : 0;
      this.currentPage = Math.min(sectionCount, sectionIndex + 1);
      this.totalPages = sectionCount;
      const ratio = Math.min(1, (sectionIndex + inSection) / sectionCount);
      this.currentPercentage = Number((ratio * 100).toFixed(2));
    } else if (location?.start?.displayed) {
      this.currentPage = Math.max(1, location.start.displayed.page || 1);
      this.totalPages = Math.max(1, location.start.displayed.total || 1);
      const displayedPct =
        location.start.percentage !== undefined && location.start.percentage !== null
          ? location.start.percentage
          : this.totalPages > 0
            ? this.currentPage / this.totalPages
            : 0;
      this.currentPercentage = Number((Math.min(1, Math.max(0, displayedPct)) * 100).toFixed(2));
    } else if (location?.start?.percentage !== undefined && location.start.percentage !== null) {
      this.currentPercentage = Number((Math.min(1, Math.max(0, location.start.percentage)) * 100).toFixed(2));
    }

    this.location = this.getCurrentLocation();
    this.onLocationChange?.(this.location);
  }

  async init(
    container: HTMLElement,
    data: Uint8Array | ArrayBuffer | string,
    initialLocator?: string,
  ): Promise<void> {
    this.container = container;
    this.container.innerHTML = '';

    this.currentCfi = '';
    this.currentPercentage = 0;
    this.currentPage = 1;
    this.totalPages = 1;
    this.currentChapterTitle = null;
    this.location = this.getCurrentLocation();

    this.hasLocations = false;
    this.clearTtsHighlight();

    // A Uint8Array may be a view into a larger buffer: pass exactly its bytes.
    const isView = data instanceof Uint8Array && data.byteLength !== data.buffer.byteLength;
    const bookData = data instanceof Uint8Array ? (isView ? data.slice() : data).buffer : data;
    const book = ePub(bookData as string | ArrayBuffer);
    this.book = book;
    await book.ready;
    // The reader was closed in the meantime.
    if (this.book !== book) return;

    const byteLength = typeof data === 'string' ? data.length : data.byteLength;
    await this.loadCachedLocations(book, byteLength);
    if (this.book !== book) return;

    this.renderedHighlightColors.clear();
    this.rendition =
      this.paginationMode === 'scroll'
        ? this.book.renderTo(container, {
            width: '100%',
            height: '100%',
            flow: 'scrolled',
            manager: 'continuous',
          })
        : this.book.renderTo(container, {
            width: '100%',
            height: '100%',
            flow: 'paginated',
            manager: 'default',
            spread: 'none',
          });

    if (this.currentColors) {
      this.applyTheme(this.currentColors);
    }

    this.attachRenditionListeners();

    const validLocator = this.isValidEpubLocator(initialLocator) ? initialLocator : undefined;

    if (validLocator) {
      this.currentCfi = validLocator;
    }
    await this.displayAt(validLocator);
    if (this.book !== book) return;

    if (!this.hasLocations) {
      void this.generateLocations(book, byteLength);
    }

    if (this.rendition.location) {
      this.updatePaginationFromLocation(this.rendition.location);
    }

    const zoomableContainer = this.container as ZoomableContainerElement | null;
    if (zoomableContainer) {
      zoomableContainer.__readerGetScrollContainer = () => {
        const epubContainer = this.container?.querySelector<HTMLElement>('.epub-container');
        if (epubContainer && epubContainer.clientHeight > 0 && epubContainer.scrollHeight > epubContainer.clientHeight) {
          return epubContainer;
        }
        const iframe = this.container?.querySelector<HTMLIFrameElement>('iframe');
        if (iframe) {
          try {
            const docEl = iframe.contentDocument?.scrollingElement as HTMLElement | null;
            if (docEl && docEl.clientHeight > 0 && docEl.scrollHeight > docEl.clientHeight) {
              return docEl;
            }
          } catch {}
        }
        return epubContainer || null;
      };
    }

    this.applyScrollContainerStyles();
  }

  private bookIdentifier(book: Book): string {
    return book.packaging?.metadata?.identifier || 'book';
  }

  private async loadCachedLocations(book: Book, byteLength: number): Promise<void> {
    const cached = await readCachedLocations(this.bookIdentifier(book), byteLength);
    if (!cached || this.book !== book) return;
    try {
      this.hasLocations = book.locations.load(cached).length > 0;
    } catch (err: unknown) {
      console.warn('[EpubEngine] Saved page positions are damaged:', err);
    }
  }

  /** Counts the pages in the background: the book is already open and can be read. */
  private async generateLocations(book: Book, byteLength: number): Promise<void> {
    try {
      (book.locations as unknown as { pause: number }).pause = LOCATION_PAUSE_MS;
      await book.locations.generate(LOCATION_CHARS);
      if (this.book !== book) return;
      this.hasLocations = true;
      if (this.rendition?.location) {
        this.updatePaginationFromLocation(this.rendition.location);
      }
      await writeCachedLocations(this.bookIdentifier(book), byteLength, book.locations.save());
    } catch (err: unknown) {
      if (this.book === book) {
        console.warn('[EpubEngine] Failed to count the pages:', err);
      }
    }
  }

  async goTo(locator: string): Promise<void> {
    if (!this.rendition) {
      return;
    }
    if (locator) {
      const trimmed = locator.trim();
      if (/^\d+$/.test(trimmed)) {
        const pageNum = parseInt(trimmed, 10);
        if (!this.hasLocations) {
          // Pages are chapters until the real ones are counted.
          const section = this.book?.spine?.get(pageNum - 1);
          if (section) await this.displayAt(section.href);
          return;
        }
        if (this.book?.locations && this.book.locations.length()) {
          const locIndex = Math.max(0, pageNum - 1);
          const targetCfi = this.book.locations.cfiFromLocation(locIndex);
          if (targetCfi && typeof targetCfi === 'string' && targetCfi !== '-1') {
            await this.displayAt(targetCfi);
            this.currentCfi = targetCfi;
            if (this.rendition?.location) {
              this.updatePaginationFromLocation(this.rendition.location);
            } else {
              this.location = this.getCurrentLocation();
            }
            return;
          }
        }
      }

      if (this.isValidEpubLocator(locator)) {
        // The reader asks for the saved position again after the book is opened at it.
        if (locator === this.rendition.location?.start?.cfi) return;
        await this.displayAt(locator);
        this.currentCfi = locator;
        if (this.rendition?.location) {
          this.updatePaginationFromLocation(this.rendition.location);
        } else {
          this.location = this.getCurrentLocation();
        }
      }
    }
  }

  private applyScrollContainerStyles(): void {
    if (!this.container) return;
    const epubContainer = this.container.querySelector('.epub-container') as HTMLElement | null;
    if (epubContainer) {
      // epubjs corrects the scroll position itself when it adds or removes chapters above. With
      // the same correction by the browser, a jump to a chapter would end far from its start.
      epubContainer.style.setProperty('overflow-anchor', 'none');
      if (this.paginationMode === 'scroll') {
        epubContainer.style.setProperty('overflow-y', 'auto', 'important');
        epubContainer.style.setProperty('-webkit-overflow-scrolling', 'touch');
        epubContainer.style.height = '100%';
      } else {
        epubContainer.style.removeProperty('overflow-y');
        epubContainer.style.removeProperty('-webkit-overflow-scrolling');
      }
    }
  }

  /** Turns the page and waits until its position is known: epubjs reports it a frame later. */
  private async relocate(move: () => Promise<void> | undefined): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const relocated = new Promise<void>((resolve) => {
      this.onRelocated = resolve;
      timeout = setTimeout(resolve, RELOCATION_TIMEOUT_MS);
    });
    try {
      await move();
      await relocated;
    } finally {
      clearTimeout(timeout);
      this.onRelocated = null;
    }
  }

  /** Shows a CFI, a chapter or the start of the book, and waits until the position is known. */
  private async displayAt(target?: string): Promise<void> {
    const display = (): Promise<void> | undefined =>
      target ? this.rendition?.display(target) : this.rendition?.display();
    await this.relocate(display);
    // Scroll mode: the font size and the chapters around change the layout after the first jump.
    const isExact = this.rendition?.location?.start?.cfi === target;
    if (this.paginationMode === 'scroll' && target?.startsWith('epubcfi(') && !isExact) {
      await this.relocate(display);
    }
  }

  /** Opens the section after the one that was read aloud, unless it was the last one. */
  private async showSectionAfter(index: number): Promise<void> {
    for (let i = index + 1; ; i++) {
      const section = this.book?.spine?.get(i);
      if (!section) return;
      if (section.linear !== false) {
        await this.displayAt(section.href);
        return;
      }
    }
  }

  async next(): Promise<void> {
    if (this.paginationMode === 'scroll' && this.ttsSection !== null) {
      const section = this.ttsSection;
      this.ttsSection = null;
      await this.showSectionAfter(section);
      return;
    }
    if (this.paginationMode === 'scroll') {
      const scrollEl = (this.container?.querySelector('.epub-container') || this.container) as HTMLElement | null;
      if (scrollEl && scrollEl.clientHeight > 0 && scrollEl.scrollHeight > scrollEl.clientHeight) {
        const canScrollDown = scrollEl.scrollTop + scrollEl.clientHeight < scrollEl.scrollHeight - 10;
        if (canScrollDown) {
          scrollEl.scrollBy({
            top: Math.round(scrollEl.clientHeight * 0.85),
            behavior: 'smooth',
          });
          return;
        }
      }
    }

    if (this.rendition) {
      await this.relocate(() => this.rendition?.next());
    }
  }

  async prev(): Promise<void> {
    if (this.paginationMode === 'scroll') {
      const scrollEl = (this.container?.querySelector('.epub-container') || this.container) as HTMLElement | null;
      if (scrollEl && scrollEl.clientHeight > 0 && scrollEl.scrollHeight > scrollEl.clientHeight) {
        const canScrollUp = scrollEl.scrollTop > 10;
        if (canScrollUp) {
          scrollEl.scrollBy({
            top: -Math.round(scrollEl.clientHeight * 0.85),
            behavior: 'smooth',
          });
          return;
        }
      }
    }

    if (this.rendition) {
      await this.relocate(() => this.rendition?.prev());
    }
  }

  override getCurrentLocation(): ReaderLocation {
    return {
      locator: this.currentCfi || '',
      currentPage: this.currentPage,
      totalPages: this.totalPages,
      progressPercentage: this.currentPercentage,
      chapterTitle: this.currentChapterTitle || undefined,
    };
  }

  override async setPaginationMode(mode: ReaderPaginationMode): Promise<void> {
    const normalized = mode === 'buttons' ? 'paginated' : mode;
    if (this.paginationMode === normalized) return;
    this.paginationMode = normalized;
    if (this.rendition && this.container && this.book) {
      const currentLoc = this.rendition.location?.start?.cfi || this.currentCfi;
      try {
        this.rendition.destroy();
      } catch {
      }
      this.renderedHighlightColors.clear();
      this.rendition =
        this.paginationMode === 'scroll'
          ? this.book.renderTo(this.container, {
              width: '100%',
              height: '100%',
              flow: 'scrolled',
              manager: 'continuous',
            })
          : this.book.renderTo(this.container, {
              width: '100%',
              height: '100%',
              flow: 'paginated',
              manager: 'default',
              spread: 'none',
            });
      if (this.currentColors) {
        this.applyTheme(this.currentColors);
      }
      this.attachRenditionListeners();
      await this.displayAt(this.isValidEpubLocator(currentLoc) ? currentLoc : undefined);
      if (this.rendition?.location) {
        this.updatePaginationFromLocation(this.rendition.location);
      }
      this.applyScrollContainerStyles();
    }
  }

  applyTheme(colors: { bg: string; text: string }): void {
    this.currentColors = colors;
    if (this.rendition) {
      this.rendition.themes.default({
        body: {
          'background-color': `${colors.bg} !important`,
          color: `${colors.text} !important`,
          'user-select': 'text !important',
          '-webkit-user-select': 'text !important',
        },
        'p, div, span, h1, h2, h3, h4, h5, h6, a, li, blockquote': {
          color: `${colors.text} !important`,
          'user-select': 'text !important',
          '-webkit-user-select': 'text !important',
        },
        '.hl-yellow': {
          'background-color': '#FEF08A !important',
          fill: '#FEF08A !important',
          'fill-opacity': '0.55 !important',
        },
        '.hl-green': {
          'background-color': '#C8E695 !important',
          fill: '#C8E695 !important',
          'fill-opacity': '0.55 !important',
        },
        '.hl-pink': {
          'background-color': '#FBCFE8 !important',
          fill: '#FBCFE8 !important',
          'fill-opacity': '0.55 !important',
        },
        '.hl-blue': {
          'background-color': '#BAE6FD !important',
          fill: '#BAE6FD !important',
          'fill-opacity': '0.55 !important',
        },
        '.hl-purple': {
          'background-color': '#E9D5FF !important',
          fill: '#E9D5FF !important',
          'fill-opacity': '0.55 !important',
        },
      });
      if (this.rendition.themes.fontSize) {
        try {
          this.rendition.themes.fontSize(`${this.currentFontSize}px`);
        } catch {}
      }
      this.injectFontSizeStyles(this.currentFontSize);
    }
  }

  private injectFontSizeToDoc(doc: Document, size: number): void {
    if (!doc || !doc.head) return;
    let style = doc.getElementById('bookstery-font-size-style') as HTMLStyleElement | null;
    if (!style) {
      style = doc.createElement('style');
      style.id = 'bookstery-font-size-style';
      doc.head.appendChild(style);
    }
    style.textContent = `
      body, p, div, span, li, a, blockquote {
        font-size: ${size}px !important;
        line-height: ${this.currentLineHeight} !important;
      }
      h1 { font-size: ${Math.round(size * 1.6)}px !important; }
      h2 { font-size: ${Math.round(size * 1.4)}px !important; }
      h3 { font-size: ${Math.round(size * 1.2)}px !important; }
      h4 { font-size: ${Math.round(size * 1.1)}px !important; }
      h5, h6 { font-size: ${size}px !important; }
    `;
  }

  private injectFontSizeStyles(size: number): void {
    if (!this.rendition) return;
    try {
      for (const content of this.getContentsList()) {
        if (content.document) {
          this.injectFontSizeToDoc(content.document, size);
        }
      }
    } catch (err) {
      console.warn('[EpubEngine] Failed to inject font size styles:', err);
    }
  }

  override setFontSize(size: number): void {
    this.currentFontSize = Math.min(Math.max(Math.round(size), 12), 36);
    if (this.rendition?.themes?.fontSize) {
      try {
        this.rendition.themes.fontSize(`${this.currentFontSize}px`);
      } catch {}
    }
    this.injectFontSizeStyles(this.currentFontSize);
  }

  /** Removes native text selection from every rendered EPUB iframe. */
  clearSelection(): void {
    try {
      const contents = (this.rendition as unknown as { getContents?: () => Contents[] | Contents })?.getContents?.();
      const list = Array.isArray(contents) ? contents : contents ? [contents] : [];
      list.forEach((c) => {
        try {
          c.window?.getSelection()?.removeAllRanges();
        } catch {}
      });
    } catch {}

    for (const content of this.getContentsList()) {
      try {
        content.window?.getSelection()?.removeAllRanges();
      } catch {
        // Iframe may already be detached.
      }
    }
  }

  /**
   * Text to read aloud. Pages: the visible one. Scroll mode: from the top of the screen to the end
   * of the section, after which `next()` opens the following section.
   */
  getCurrentPageText(): string {
    if (!this.rendition) return '';
    try {
      const isScroll = this.paginationMode === 'scroll';
      const text = this.readVisibleRange('page', isScroll ? 'section' : 'page');
      if (text) {
        const start = this.rendition.location.start;
        const node = this.rendition.getRange(start.cfi).startContainer;
        const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
        this.ttsBlock = element?.closest<HTMLElement>(TEXT_BLOCKS) ?? null;
        this.ttsSection = isScroll ? start.index : null;
        return text;
      }
      const texts: string[] = [];
      for (const content of this.getContentsList()) {
        const body = content.document?.body;
        if (body) {
          const text = body.innerText || body.textContent || '';
          if (text.trim()) {
            texts.push(text.trim());
          }
        }
      }
      return texts.join('\n\n');
    } catch (err) {
      console.warn('[EpubEngine] Failed to extract page text:', err);
      return '';
    }
  }

  getVisibleText(): string {
    try {
      return this.readVisibleRange('page', 'page');
    } catch (err) {
      console.warn('[EpubEngine] Failed to extract visible text:', err);
      return '';
    }
  }

  async getRecapText(): Promise<BookTextExcerpt | null> {
    const index = this.rendition?.location?.start?.index;
    if (typeof index !== 'number') return null;
    return buildChapterRecap(this.sectionsBefore(index), () => {
      let text = '';
      try {
        text = this.readVisibleRange('section', 'page');
      } catch (err) {
        console.warn('[EpubEngine] Failed to extract chapter text:', err);
      }
      return { title: this.currentChapterTitle, text };
    });
  }

  /** Text of the section at the top of the screen; either end is the screen's or the section's. */
  private readVisibleRange(from: 'page' | 'section', to: 'page' | 'section'): string {
    const location = this.rendition?.location;
    if (!this.rendition || !location?.start?.cfi) return '';

    // getRange() returns nothing for a section that is not rendered, whatever its type says.
    const start: Range | undefined = this.rendition.getRange(location.start.cfi);
    const body = start?.startContainer.ownerDocument?.body;
    if (!start || !body) return '';
    const end: Range | undefined = to === 'page' && location.end?.cfi
      ? this.rendition.getRange(location.end.cfi)
      : undefined;
    const endBody = end?.endContainer.ownerDocument?.body;

    const range = body.ownerDocument.createRange();
    range.selectNodeContents(body);
    if (from === 'page') range.setStart(start.startContainer, start.startOffset);
    if (end && endBody === body) range.setEnd(end.endContainer, end.endOffset);
    const texts = [extractBlockText(range.cloneContents())];

    // In scroll mode the next section may already be on the screen.
    if (end && endBody && endBody !== body) {
      const next = endBody.ownerDocument.createRange();
      next.selectNodeContents(endBody);
      next.setEnd(end.endContainer, end.endOffset);
      texts.push(extractBlockText(next.cloneContents()));
    }
    return texts.filter(Boolean).join('\n');
  }

  /** Spine sections before the given one, the nearest first, read without rendering them. */
  private async *sectionsBefore(index: number): AsyncGenerator<BookTextExcerpt> {
    for (let i = index - 1; i >= 0; i--) {
      const section = this.book?.spine.get(i);
      if (!this.book || !section?.url || section.linear === false) continue;
      try {
        const loaded = (await this.book.load(section.url)) as Partial<Document>;
        const body = loaded.querySelector?.('body');
        if (!body) continue;
        yield {
          title: this.book?.navigation?.get(section.href)?.label?.trim() || null,
          text: extractBlockText(body),
        };
      } catch (err) {
        console.warn('[EpubEngine] Failed to read a previous section:', err);
      }
    }
  }

  highlightTtsSentence(sentenceText: string, _sentenceIndex: number): void {
    this.removeTtsMarks();
    // Only the innermost blocks: a wrapper of the whole chapter contains every sentence too.
    const blocks = this.getContentsList()
      .flatMap(({ document: doc }) =>
        Array.from(doc?.body?.querySelectorAll<HTMLElement>(TEXT_BLOCKS) ?? []),
      )
      .filter((block) => !block.querySelector(TEXT_BLOCKS));
    const from = this.ttsBlock ? Math.max(0, blocks.indexOf(this.ttsBlock)) : 0;
    const index = findSpokenBlock(blocks, sentenceText, from);
    const block = index === null ? null : blocks[index];
    if (!block) return;

    this.ttsBlock = block;
    this.addTtsStyle(block.ownerDocument);
    block.classList.add('tts-active-span');
    if (this.paginationMode === 'scroll') {
      // A page is already on the screen; scrolling would shift its columns.
      block.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  private addTtsStyle(doc: Document): void {
    if (doc.getElementById('tts-highlight-style')) return;
    const style = doc.createElement('style');
    style.id = 'tts-highlight-style';
    style.textContent = `
      .tts-active-span {
        background-color: rgba(250, 204, 21, 0.35) !important;
        border-radius: 2px !important;
      }
    `;
    doc.head.appendChild(style);
  }

  private removeTtsMarks(): void {
    for (const { document: doc } of this.getContentsList()) {
      doc?.querySelectorAll('.tts-active-span').forEach((element) => {
        element.classList.remove('tts-active-span');
      });
    }
  }

  clearTtsHighlight(): void {
    this.removeTtsMarks();
    this.ttsBlock = null;
    this.ttsSection = null;
  }

  override destroy(): void {
    this.clearTtsHighlight();
    this.hasLocations = false;
    if (this.rendition) {
      try {
        this.rendition.destroy();
      } catch {
      }
      this.rendition = null;
    }

    if (this.book) {
      try {
        this.book.destroy();
      } catch {
      }
      this.book = null;
    }

    this.currentCfi = '';
    this.currentPercentage = 0;
    this.currentPage = 1;
    this.totalPages = 1;
    this.currentChapterTitle = null;
    this.location = this.getCurrentLocation();

    if (this.container) {
      delete (this.container as ZoomableContainerElement).__readerGetScrollContainer;
    }

    super.destroy();
  }
}

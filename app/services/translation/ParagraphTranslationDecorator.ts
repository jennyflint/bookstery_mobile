import type {
  ParagraphTranslateFn,
  ParagraphTranslationFallback,
  ParagraphTranslationLabels,
  ParagraphTranslationPosition,
} from '../../types';
import { TranslationRequestError, isTranslationRateLimitError } from './TranslationService';

/** Marker attribute on every node injected into book content (never part of the book itself). */
export const PARAGRAPH_TRANSLATION_UI_ATTR = 'data-bks-tr-ui';

const MIN_PARAGRAPH_LENGTH = 12;
const LETTER_REGEX = /\p{L}/u;
const BUTTON_SIZE = 28;
const BUTTON_GAP = 4;
const EDGE_PADDING = 2;
const SCAN_STEP_PX = 14;
const SCROLL_SETTLE_MS = 160;
const FALLBACK_REFRESH_MS = 1200;

const ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
  'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/>' +
  '<path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>';

const BUTTON_STYLE = [
  'position:absolute',
  'z-index:25',
  'display:none',
  'align-items:center',
  'justify-content:center',
  `width:${BUTTON_SIZE}px`,
  `height:${BUTTON_SIZE}px`,
  'padding:0',
  'margin:0',
  'border:0',
  'border-radius:9999px',
  'background:transparent',
  'cursor:pointer',
  'opacity:0.55',
  'transition:opacity 120ms ease',
  'user-select:none',
  '-webkit-user-select:none',
  '-webkit-tap-highlight-color:transparent',
  'touch-action:manipulation',
].join(';');

const BLOCK_STYLE = [
  'display:block',
  'position:relative',
  'padding:0.35em 2em 0.35em 0.7em',
  'border-left:3px solid rgba(99,102,241,0.7)',
  'border-radius:4px',
  'background:rgba(99,102,241,0.08)',
  'font-size:0.92em',
  'font-style:italic',
  'text-indent:0',
  'text-align:left',
  'user-select:none',
  '-webkit-user-select:none',
].join(';');

const CLOSE_STYLE = [
  'position:absolute',
  'top:0.15em',
  'right:0.15em',
  'display:inline-flex',
  'align-items:center',
  'justify-content:center',
  'width:1.6em',
  'height:1.6em',
  'border-radius:9999px',
  'font-size:1em',
  'font-style:normal',
  'line-height:1',
  'opacity:0.55',
  'cursor:pointer',
  'user-select:none',
  '-webkit-user-select:none',
  '-webkit-tap-highlight-color:transparent',
].join(';');

interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A paragraph located on screen, with geometry already mapped to the host document. */
interface LocatedParagraph {
  paragraph: HTMLElement;
  /** Rect of the first rendered line, in host-document viewport coordinates. */
  firstLine: ScreenRect;
  /** Right edge of the paragraph box that holds the first line. */
  boxRight: number;
}

/**
 * Shows ONE floating Google Translate button next to the first line of the first paragraph
 * the user is currently reading. Tapping it inserts the translation under that paragraph.
 * Works for paragraphs in the host document and in same-origin iframes (EPUB).
 */
export class ParagraphTranslationDecorator {
  private readonly translate: ParagraphTranslateFn;
  private readonly labels: ParagraphTranslationLabels;
  private readonly position: ParagraphTranslationPosition;
  private readonly fallback: ParagraphTranslationFallback | null;
  private readonly cache = new Map<string, string>();
  private readonly watchedFrameWindows = new Set<Window>();
  private host: HTMLElement | null = null;
  private button: HTMLButtonElement | null = null;
  private current: HTMLElement | null = null;
  private observer: MutationObserver | null = null;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private scrollFrame: number | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;
  private readonly onScroll = (): void => this.handleScroll();
  private readonly onResize = (): void => this.scheduleUpdate();

  constructor(
    translate: ParagraphTranslateFn,
    labels: ParagraphTranslationLabels,
    position: ParagraphTranslationPosition = 'below',
    fallback: ParagraphTranslationFallback | null = null,
  ) {
    this.translate = translate;
    this.labels = labels;
    this.position = position;
    this.fallback = fallback;
  }

  /** @param host Non-transformed reader viewport element; the button is positioned inside it. */
  attach(host: HTMLElement): void {
    this.detach();
    const doc = host?.ownerDocument;
    if (!doc) return;
    this.host = host;
    const view = doc.defaultView;

    const button = doc.createElement('button');
    button.type = 'button';
    button.setAttribute('data-testid', 'paragraph-translate-button');
    button.setAttribute('style', BUTTON_STYLE);
    button.innerHTML = ICON_SVG;
    this.setButtonLabel(button, false);
    // Keep reader gestures (page tap, center tap, pinch, selection) away from the button.
    const stop = (event: Event): void => event.stopPropagation();
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    button.addEventListener('touchstart', stop, { passive: true });
    button.addEventListener('touchend', stop);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void this.toggleCurrent();
    });
    host.appendChild(button);
    this.button = button;

    doc.addEventListener('scroll', this.onScroll, true);
    view?.addEventListener('resize', this.onResize);

    if (view) {
      this.observer = new view.MutationObserver(() => this.scheduleUpdate());
      this.observer.observe(host, { childList: true, subtree: true });
    }
    // Safety net for layout changes that emit no scroll/mutation (fonts, EPUB relocation).
    this.fallbackTimer = setInterval(() => {
      if (!this.settleTimer) this.update();
    }, FALLBACK_REFRESH_MS);

    this.scheduleUpdate();
  }

  detach(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    if (this.scrollFrame !== null) cancelAnimationFrame(this.scrollFrame);
    this.scrollFrame = null;
    if (this.fallbackTimer) clearInterval(this.fallbackTimer);
    this.settleTimer = null;
    this.fallbackTimer = null;
    this.observer?.disconnect();
    this.observer = null;

    const hostDoc = this.host?.ownerDocument;
    if (hostDoc) {
      const doc = hostDoc;
      doc.removeEventListener('scroll', this.onScroll, true);
      doc.defaultView?.removeEventListener('resize', this.onResize);
      removeInjectedNodes(doc);
    }
    for (const win of this.watchedFrameWindows) {
      try {
        win.removeEventListener('scroll', this.onScroll, true);
        removeInjectedNodes(win.document);
      } catch {
        // The frame may already be gone.
      }
    }
    this.watchedFrameWindows.clear();
    this.button?.remove();
    this.button = null;
    this.host = null;
    this.current = null;
  }

  /** Recomputes which paragraph is being read and moves the button next to it. */
  update(): void {
    const button = this.button;
    if (!button || !this.host) return;

    const located = this.locateReadingParagraph();
    if (!located) {
      button.style.display = 'none';
      this.current = null;
      return;
    }

    this.current = located.paragraph;
    const hostRect = this.host.getBoundingClientRect();
    const lineHeight = located.firstLine.bottom - located.firstLine.top;

    let left = located.boxRight + BUTTON_GAP - hostRect.left;
    const maxLeft = hostRect.width - BUTTON_SIZE - EDGE_PADDING;
    if (left > maxLeft) left = maxLeft;
    const top = located.firstLine.top - hostRect.top + (lineHeight - BUTTON_SIZE) / 2;

    button.style.left = `${Math.round(left)}px`;
    button.style.top = `${Math.round(Math.max(EDGE_PADDING, top))}px`;
    button.style.color = getTextColor(located.paragraph);
    button.style.display = 'inline-flex';
    this.setButtonLabel(button, isTranslationVisible(located.paragraph));
  }

  /** Translates (or hides the translation of) the paragraph the button currently points at. */
  async toggleCurrent(): Promise<void> {
    const p = this.current;
    if (!p || !p.isConnected) return;
    const doc = p.ownerDocument;
    const text = getParagraphText(p);

    let wrapper = getOwnUiWrapper(p);
    let block = wrapper?.querySelector<HTMLElement>('[data-bks-tr-block]') ?? null;

    if (block && block.dataset.state === 'done' && block.dataset.source === text) {
      block.style.display = block.style.display === 'none' ? 'block' : 'none';
      this.afterToggle(p);
      return;
    }
    if (block?.dataset.state === 'loading') return;

    if (!wrapper) {
      wrapper = doc.createElement('span');
      wrapper.setAttribute(PARAGRAPH_TRANSLATION_UI_ATTR, '');
      wrapper.setAttribute('contenteditable', 'false');
      // Kept INSIDE the paragraph (first or last child) so sibling indexes (EPUB CFIs,
      // FB2 ids) never shift; only offsets within this one paragraph are affected.
      if (this.position === 'above') {
        p.insertBefore(wrapper, p.firstChild);
      } else {
        p.appendChild(wrapper);
      }
    }
    if (!block) {
      block = this.createBlock(doc, p);
      wrapper.appendChild(block);
    }
    block.style.display = 'block';
    block.dataset.source = text;

    // During the rate-limit cooldown, skip the API and go straight to the translator app.
    if (!this.cache.has(text) && this.fallback?.isRateLimited()) {
      await this.openExternally(block, p, text);
      return;
    }

    block.dataset.state = 'loading';
    setBlockText(block, this.labels.loading);
    this.afterToggle(p);

    try {
      let translated = this.cache.get(text);
      if (translated === undefined) {
        translated = await this.translate(text);
        if (translated) this.cache.set(text, translated);
      }
      if (!translated) throw new Error('Empty translation');
      setBlockText(block, translated);
      block.dataset.state = 'done';
    } catch (err) {
      console.warn('[ParagraphTranslation] Translation failed:', err);
      if (this.fallback && isTranslationRateLimitError(err)) {
        this.fallback.markRateLimited();
        await this.openExternally(block, p, text);
        return;
      }
      setBlockText(block, this.describeError(err));
      block.dataset.state = 'error';
    }
    this.afterToggle(p);
  }

  /** Hands the paragraph over to the Google Translate app/site and explains why in the block. */
  private async openExternally(block: HTMLElement, p: HTMLElement, text: string): Promise<void> {
    block.dataset.state = 'external';
    setBlockText(block, this.labels.openedExternally);
    this.afterToggle(p);
    try {
      await this.fallback?.openExternal(text);
    } catch (err) {
      console.warn('[ParagraphTranslation] Opening Google Translate failed:', err);
      setBlockText(block, this.labels.rateLimited);
    }
  }

  private describeError(err: unknown): string {
    if (err instanceof TranslationRequestError) {
      return err.status === 429 ? this.labels.rateLimited : `${this.labels.error} (HTTP ${err.status})`;
    }
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline || (err instanceof Error && err.name === 'AbortError')) {
      return this.labels.offline;
    }
    if (isTranslationRateLimitError(err)) {
      return this.labels.rateLimited;
    }
    return this.labels.error;
  }

  /** Builds the translation block: a text holder plus a close (×) button. */
  private createBlock(doc: Document, p: HTMLElement): HTMLElement {
    const block = doc.createElement('span');
    block.setAttribute('data-bks-tr-block', '');
    const margin = this.position === 'above' ? 'margin:0.2em 0 0.45em' : 'margin:0.45em 0 0.2em';
    block.setAttribute('style', `${BLOCK_STYLE};${margin}`);

    const text = doc.createElement('span');
    text.setAttribute('data-bks-tr-text', '');
    block.appendChild(text);

    const close = doc.createElement('span');
    close.setAttribute('data-bks-tr-close', '');
    close.setAttribute('role', 'button');
    close.setAttribute('tabindex', '0');
    close.setAttribute('aria-label', this.labels.close);
    close.setAttribute('title', this.labels.close);
    close.setAttribute('style', CLOSE_STYLE);
    close.textContent = '\u2715';

    const hide = (event: Event): void => {
      event.preventDefault();
      event.stopPropagation();
      block.style.display = 'none';
      this.afterToggle(p);
      this.scheduleUpdate();
    };
    // Keep reader gestures (page tap, center tap, selection) away from the close button.
    close.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    close.addEventListener('touchstart', (event) => event.stopPropagation(), { passive: true });
    close.addEventListener('touchend', (event) => event.stopPropagation());
    close.addEventListener('click', hide);
    close.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') hide(event);
    });
    block.appendChild(close);
    return block;
  }

  private afterToggle(p: HTMLElement): void {
    if (this.button && this.current === p) {
      this.setButtonLabel(this.button, isTranslationVisible(p));
    }
  }

  /** Keeps the button glued to the paragraph while scrolling (at most once per frame). */
  private handleScroll(): void {
    // One more pass after scrolling settles, in case the last frame was mid-layout.
    this.scheduleUpdate();
    if (this.scrollFrame !== null) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = null;
      this.update();
    });
  }

  private scheduleUpdate(): void {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      this.update();
    }, SCROLL_SETTLE_MS);
  }

  /**
   * Probes the visible area top-down and returns the first paragraph whose first line
   * starts on screen. Falls back to the paragraph covering the top edge when a single
   * paragraph fills the whole screen.
   */
  private locateReadingParagraph(): LocatedParagraph | null {
    const host = this.host;
    if (!host) return null;
    const doc = host.ownerDocument;
    if (typeof doc.elementsFromPoint !== 'function') return null;

    const view = host.getBoundingClientRect();
    if (view.width <= 0 || view.height <= 0) return null;
    const x = view.left + view.width / 2;
    let fallback: LocatedParagraph | null = null;
    const seen = new Set<HTMLElement>();

    for (let y = view.top + 2; y < view.bottom - 2; y += SCAN_STEP_PX) {
      const p = this.paragraphAt(doc, x, y);
      if (!p || seen.has(p)) continue;
      seen.add(p);

      const located = measureParagraph(p);
      if (!located) continue;
      const line = located.firstLine;
      const isOnScreen =
        line.top >= view.top - 1 &&
        line.bottom <= view.bottom &&
        line.right > view.left &&
        line.left < view.right;
      if (isOnScreen) return located;
      if (!fallback && line.top < view.top) fallback = located;
    }
    return fallback ? this.clampFallback(fallback, view) : null;
  }

  /** Pins the button to the top edge when the paragraph's first line is above the screen. */
  private clampFallback(located: LocatedParagraph, view: DOMRect): LocatedParagraph {
    const height = located.firstLine.bottom - located.firstLine.top;
    return {
      ...located,
      firstLine: { ...located.firstLine, top: view.top, bottom: view.top + height },
    };
  }

  private paragraphAt(doc: Document, x: number, y: number): HTMLElement | null {
    for (const el of doc.elementsFromPoint(x, y)) {
      if (el === this.button) continue;
      if (el.tagName === 'IFRAME') {
        return this.paragraphInFrame(el as HTMLIFrameElement, x, y);
      }
      const p = el.closest('p') as HTMLElement | null;
      if (p) return isTranslatable(p) ? p : null;
    }
    return null;
  }

  private paragraphInFrame(frame: HTMLIFrameElement, x: number, y: number): HTMLElement | null {
    let frameDoc: Document | null = null;
    try {
      frameDoc = frame.contentDocument;
    } catch {
      return null;
    }
    const frameWin = frameDoc?.defaultView;
    if (!frameDoc || !frameWin || typeof frameDoc.elementsFromPoint !== 'function') return null;

    if (!this.watchedFrameWindows.has(frameWin)) {
      this.watchedFrameWindows.add(frameWin);
      frameWin.addEventListener('scroll', this.onScroll, true);
    }

    const rect = frame.getBoundingClientRect();
    const scale = frame.offsetWidth > 0 ? rect.width / frame.offsetWidth : 1;
    const localX = (x - rect.left) / scale;
    const localY = (y - rect.top) / scale;
    for (const el of frameDoc.elementsFromPoint(localX, localY)) {
      const p = el.closest('p') as HTMLElement | null;
      if (p) return isTranslatable(p) ? p : null;
    }
    return null;
  }

  private setButtonLabel(button: HTMLElement, isActive: boolean): void {
    const label = isActive ? this.labels.hide : this.labels.translate;
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.style.opacity = isActive ? '0.95' : '0.55';
  }
}

/** Returns the paragraph's own text, ignoring any injected translation UI. */
export function getParagraphText(p: HTMLElement): string {
  const clone = p.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(`[${PARAGRAPH_TRANSLATION_UI_ATTR}]`).forEach((node) => node.remove());
  return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

function isTranslatable(p: HTMLElement): boolean {
  const text = getParagraphText(p);
  return text.length >= MIN_PARAGRAPH_LENGTH && LETTER_REGEX.test(text);
}

function setBlockText(block: HTMLElement, value: string): void {
  const holder = block.querySelector<HTMLElement>('[data-bks-tr-text]');
  if (holder) holder.textContent = value;
}

/** Returns the translation wrapper injected directly into this paragraph, if any. */
function getOwnUiWrapper(p: HTMLElement): HTMLElement | null {
  for (const child of Array.from(p.children)) {
    if (child.hasAttribute(PARAGRAPH_TRANSLATION_UI_ATTR)) return child as HTMLElement;
  }
  return null;
}

function isTranslationVisible(p: HTMLElement): boolean {
  const block = getOwnUiWrapper(p)?.querySelector<HTMLElement>('[data-bks-tr-block]');
  return !!block && block.style.display !== 'none';
}

function removeInjectedNodes(doc: Document): void {
  try {
    doc.querySelectorAll(`[${PARAGRAPH_TRANSLATION_UI_ATTR}]`).forEach((node) => node.remove());
  } catch {
    // Document already torn down.
  }
}

function getTextColor(p: HTMLElement): string {
  try {
    return p.ownerDocument.defaultView?.getComputedStyle(p).color || 'currentColor';
  } catch {
    return 'currentColor';
  }
}

/** Maps a rect from the paragraph's own document (maybe an iframe) to the top-level viewport. */
function toHostRect(rect: ScreenRect, p: HTMLElement): ScreenRect {
  const frame = p.ownerDocument.defaultView?.frameElement as HTMLElement | null | undefined;
  if (!frame) return rect;
  const frameRect = frame.getBoundingClientRect();
  const scale = frame.offsetWidth > 0 ? frameRect.width / frame.offsetWidth : 1;
  return {
    left: frameRect.left + rect.left * scale,
    right: frameRect.left + rect.right * scale,
    top: frameRect.top + rect.top * scale,
    bottom: frameRect.top + rect.bottom * scale,
  };
}

function measureParagraph(p: HTMLElement): LocatedParagraph | null {
  const doc = p.ownerDocument;
  // Measure the paragraph's own text only, skipping an injected translation block.
  const ownNodes = Array.from(p.childNodes).filter(
    (node) => !(node.nodeType === 1 && (node as Element).hasAttribute(PARAGRAPH_TRANSLATION_UI_ATTR)),
  );
  const firstOwn = ownNodes[0];
  const lastOwn = ownNodes[ownNodes.length - 1];
  const range = doc.createRange();
  if (firstOwn && lastOwn) {
    range.setStartBefore(firstOwn);
    range.setEndAfter(lastOwn);
  } else {
    range.selectNodeContents(p);
  }
  const lineRects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  const boxes = Array.from(p.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  const firstLineRaw = lineRects[0] ?? boxes[0];
  if (!firstLineRaw) return null;

  // In paginated EPUB a paragraph can be split across columns: use the fragment with the first line.
  const box =
    boxes.find((b) => firstLineRaw.top >= b.top - 1 && firstLineRaw.top <= b.bottom) ??
    boxes[0] ??
    firstLineRaw;

  const firstLine = toHostRect(firstLineRaw, p);
  const boxRect = toHostRect(box, p);
  return { paragraph: p, firstLine, boxRight: boxRect.right };
}

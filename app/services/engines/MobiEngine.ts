import { FlowTextEngine } from './FlowTextEngine';
import { MobiParser } from './MobiParser';
import { escapeHtml, sanitizeBookMarkup } from '../../utils/sanitizeHtml';
import type { ReaderPaginationMode, ZoomableContainerElement } from '../../types';

/** Smallest valid file: the header of the PalmDB container. */
const MIN_MOBI_BYTES = 78;

const TEXT_CLASS = 'text-[length:inherit] leading-[inherit] cursor-text';
const BLOCK_DESCENDANTS = 'p, h1, h2, h3, h4, h5, h6, blockquote, img, div';
/** Elements that lose their meaning when their content is moved into a paragraph. */
const KEPT_TAGS = new Set(['ul', 'ol', 'dl', 'table']);
/** Elements that belong to the text around them. */
const INLINE_TAGS = new Set([
  'a', 'abbr', 'acronym', 'b', 'bdi', 'bdo', 'big', 'cite', 'code', 'dfn', 'em', 'font', 'i',
  'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup',
  'time', 'tt', 'u', 'var',
]);

export class MobiEngine extends FlowTextEngine {
  protected override readonly format = 'mobi';
  protected override paginationMode: ReaderPaginationMode = 'scroll';

  /** Block numbers in use by saved positions: one per element, as in the first app versions. */
  private savedCounter: number = 0;
  /** Numbers of elements without content; they lead to the next visible block. */
  private pendingNumbers: number[] = [];

  async init(
    container: HTMLElement,
    data: Uint8Array | ArrayBuffer | string | Blob,
    initialLocator?: string,
  ): Promise<void> {
    this.resetDocument(container);
    this.savedCounter = 0;
    this.pendingNumbers = [];

    const bytes = await this.normalizeToUint8Array(data);
    if (bytes.length < MIN_MOBI_BYTES) {
      const text = typeof data === 'string' ? data : new TextDecoder().decode(bytes);
      this.renderDocument(text.includes('<') ? text : `<p>${escapeHtml(text)}</p>`);
    } else {
      this.renderDocument(MobiParser.parseDocument(bytes).htmlContent);
    }

    if (initialLocator) {
      await this.goTo(initialLocator);
    }
  }

  private async normalizeToUint8Array(
    data: Uint8Array | ArrayBuffer | string | Blob,
  ): Promise<Uint8Array> {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    return new Uint8Array(await data.arrayBuffer());
  }

  private renderDocument(htmlContent: string): void {
    const source = new DOMParser().parseFromString(htmlContent, 'text/html');

    // Strip scripts, event handlers and script URLs while the document is still inert.
    sanitizeBookMarkup(source);
    // Links inside the book use Kindle addresses, which would open as a broken page of the app.
    source.querySelectorAll('a[href]').forEach((link) => {
      if (!/^(?:https?|mailto):/i.test(link.getAttribute('href') ?? '')) {
        link.removeAttribute('href');
      }
    });

    const article = this.createArticle();
    if (source.body.children.length > 0) {
      this.renderChildren(source.body, article);
    } else {
      for (const part of (source.body.textContent ?? '').split(/\n\s*\n|\r\n\s*\r\n/)) {
        const text = part.trim();
        if (!text) continue;
        const paragraph = document.createElement('p');
        paragraph.textContent = text;
        this.addBlock(paragraph, article, [this.savedCounter++]);
      }
    }
    this.addNumbersToLastBlock(this.pendingNumbers);
    this.mountArticle(article, this.savedCounter);

    if (this.container) {
      (this.container as unknown as ZoomableContainerElement).__readerGetContentSize = () => ({
        width: this.scrollContainer?.scrollWidth || 0,
        height: this.scrollContainer?.scrollHeight || 0,
      });
    }
  }

  /** Renders the content of a container; text that is not inside any block becomes a paragraph. */
  private renderChildren(source: Element, article: HTMLElement): void {
    let run: Node[] = [];
    let runNumbers: number[] = [];
    const flush = (): void => {
      const paragraph = document.createElement('p');
      paragraph.append(...run);
      this.addBlock(paragraph, article, runNumbers);
      run = [];
      runNumbers = [];
    };

    for (const node of Array.from(source.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        run.push(node);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;

      const element = node as Element;
      const tag = element.localName;
      if (tag === 'br') {
        runNumbers.push(this.savedCounter++);
        flush();
      } else if (INLINE_TAGS.has(tag) && !element.querySelector(BLOCK_DESCENDANTS)) {
        runNumbers.push(this.savedCounter++);
        run.push(element);
      } else {
        flush();
        this.renderBlock(element, article);
      }
    }
    flush();
  }

  private renderBlock(source: Element, article: HTMLElement): void {
    const tag = source.localName;
    const isHeading = /^h[1-6]$/.test(tag);
    const isQuote = tag === 'blockquote' || tag === 'pre';

    if (!isHeading && !isQuote && tag !== 'img' && tag !== 'p') {
      if (source.querySelector(BLOCK_DESCENDANTS)) {
        this.renderChildren(source, article);
        return;
      }
    }

    const savedNumbers = [this.savedCounter++];
    if (tag === 'title') {
      // KF8 joins the files of the book, so their <title> elements end up inside the text.
      this.pendingNumbers.push(...savedNumbers);
      return;
    }
    if (tag === 'img') {
      const image = document.importNode(source, true) as HTMLImageElement;
      image.classList.add('max-w-full', 'my-4', 'rounded', 'mx-auto', 'block');
      image.decoding = 'async';
      this.addBlock(image, article, savedNumbers);
      return;
    }

    const block = document.createElement(
      isHeading || isQuote || KEPT_TAGS.has(tag) ? tag : 'p',
    );
    // Moves the nodes: copying them as HTML would duplicate every embedded image in memory.
    block.append(...Array.from(source.childNodes));
    if (isHeading) {
      block.className = 'font-bold tracking-tight my-4';
    } else if (isQuote) {
      block.className = 'border-l-4 border-zinc-300 pl-4 italic my-4';
    } else if (tag === 'ul') {
      block.className = 'list-disc pl-6';
    } else if (tag === 'ol') {
      block.className = 'list-decimal pl-6';
    }
    this.addBlock(block, article, savedNumbers);
  }

  private addBlock(element: HTMLElement, article: HTMLElement, savedNumbers: number[]): void {
    const isImage = element.localName === 'img';
    if (!isImage && !element.textContent?.trim() && !element.querySelector('img')) {
      this.pendingNumbers.push(...savedNumbers);
      return;
    }
    if (!isImage) {
      element.className = `mobi-paragraph ${element.className} ${TEXT_CLASS}`;
    }
    article.appendChild(element);
    this.registerBlock(element, [...savedNumbers, ...this.pendingNumbers]);
    this.pendingNumbers = [];
  }

  private headingText(index: number): string | null {
    const block = this.blocks[index];
    return block && /^h[1-6]$/.test(block.localName) ? block.textContent?.trim() || null : null;
  }

  protected override chapterStart(index: number): number {
    let start = index;
    while (start > 0 && this.headingText(start) === null) start--;
    return start;
  }

  protected override chapterTitleAt(index: number): string | null {
    return this.headingText(this.chapterStart(index));
  }

  override setPaginationMode(mode: ReaderPaginationMode): void {
    this.paginationMode = mode;
  }

  override destroy(): void {
    if (this.container) {
      delete (this.container as unknown as ZoomableContainerElement).__readerGetContentSize;
    }
    super.destroy();
  }
}

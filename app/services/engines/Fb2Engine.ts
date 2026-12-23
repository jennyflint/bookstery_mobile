import { FlowTextEngine } from './FlowTextEngine';
import { decodeFb2Bytes, readFb2Archive } from './fb2Text';

interface Fb2Section {
  title: string | null;
}

const PARAGRAPH_CLASS = 'fb2-paragraph text-[length:inherit] leading-[inherit] cursor-text';

/** Elements shown as one paragraph, with the classes that set them apart from plain text. */
const PARAGRAPH_TAGS: Record<string, string> = {
  p: '',
  subtitle: 'font-semibold',
  v: 'pl-6',
  'text-author': 'text-right italic',
  date: 'text-right italic',
};

/** Elements that hold paragraphs: the HTML tag and classes they are shown with. */
const CONTAINER_TAGS: Record<string, { tag: string; className: string }> = {
  epigraph: { tag: 'blockquote', className: 'pl-8 italic space-y-2' },
  cite: { tag: 'blockquote', className: 'border-l-4 border-zinc-300 pl-4 space-y-2' },
  annotation: { tag: 'div', className: 'italic space-y-2' },
  poem: { tag: 'div', className: 'my-4 space-y-4' },
  stanza: { tag: 'div', className: 'space-y-1' },
};

const INLINE_TAGS: Record<string, string> = {
  strong: 'strong',
  b: 'strong',
  emphasis: 'em',
  em: 'em',
  i: 'em',
  strikethrough: 's',
  sub: 'sub',
  sup: 'sup',
  code: 'code',
};

function tagOf(element: Element): string {
  return element.localName.toLowerCase();
}

/** Text of an FB2 title: one or several paragraphs. */
function titleText(title: Element): string | null {
  const lines = Array.from(title.querySelectorAll('p'));
  const text = (lines.length > 0 ? lines : [title])
    .map((line) => line.textContent ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

/** Link target of an image; the namespace prefix differs between books (l:, xlink:, none). */
function hrefOf(element: Element): string {
  const attribute = Array.from(element.attributes).find(
    ({ name }) => name === 'href' || name.endsWith(':href'),
  );
  return attribute?.value.replace(/^#/, '') ?? '';
}

/**
 * Block numbers of the first app versions. They rendered the paragraphs of a nested section once
 * for every section around it and counted each copy, and saved positions and highlights still use
 * these numbers.
 */
function readSavedNumbers(source: Document): { numbers: Map<Element, number[]>; total: number } {
  const numbers = new Map<Element, number[]>();
  let total = 0;
  const count = (paragraph: Element): void => {
    if (paragraph.closest('title')) return;
    const known = numbers.get(paragraph);
    if (known) {
      known.push(total);
    } else {
      numbers.set(paragraph, [total]);
    }
    total++;
  };

  source.querySelectorAll('body').forEach((body) => {
    const sections = body.querySelectorAll('section');
    if (sections.length > 0) {
      sections.forEach((section) => section.querySelectorAll('p, subtitle').forEach(count));
    } else {
      body.querySelectorAll('p').forEach(count);
    }
  });
  return { numbers, total };
}

export class Fb2Engine extends FlowTextEngine {
  protected override readonly format = 'fb2';

  /** Section of every text block. */
  private blockSections: Fb2Section[] = [];
  private binaries: Map<string, Element> = new Map();
  private imageUrls: Map<string, string | null> = new Map();
  private savedParagraphNumbers: Map<Element, number[]> = new Map();

  async init(
    container: HTMLElement,
    data: Uint8Array | ArrayBuffer | string,
    initialLocator?: string,
  ): Promise<void> {
    this.resetDocument(container);
    this.blockSections = [];

    const xml = await this.readXml(data);
    const source = new DOMParser().parseFromString(xml, 'text/xml');
    const parserError = source.querySelector('parsererror');
    if (parserError) {
      throw new Error(`FB2 XML Parsing Error: ${parserError.textContent || 'Unknown error'}`);
    }

    this.renderBook(source);

    if (initialLocator) {
      await this.goTo(initialLocator);
    }
  }

  private async readXml(data: Uint8Array | ArrayBuffer | string): Promise<string> {
    if (typeof data === 'string') {
      return data;
    }
    const bytes = await readFb2Archive(data instanceof Uint8Array ? data : new Uint8Array(data));
    if (!bytes) {
      throw new Error('No .fb2 entry found in the provided ZIP archive');
    }
    return decodeFb2Bytes(bytes);
  }

  private renderBook(source: Document): void {
    source.querySelectorAll('binary').forEach((binary) => {
      const id = binary.getAttribute('id');
      if (id) this.binaries.set(id, binary);
    });
    const { numbers, total } = readSavedNumbers(source);
    this.savedParagraphNumbers = numbers;

    const article = this.createArticle();
    source.querySelectorAll('body').forEach((body) => {
      this.renderSection(body, article, { title: null });
    });
    this.mountArticle(article, total);

    // The source document is as large as the book: do not keep it.
    this.binaries.clear();
    this.savedParagraphNumbers.clear();
  }

  private renderSection(source: Element, parent: HTMLElement, outer: Fb2Section): void {
    const isBody = tagOf(source) === 'body';
    const element = document.createElement('section');
    element.className = isBody ? 'fb2-body' : 'fb2-section my-6 space-y-3';

    const title = Array.from(source.children).find((child) => tagOf(child) === 'title');
    const text = title ? titleText(title) : null;
    if (text) {
      const heading = document.createElement(isBody ? 'h1' : 'h2');
      heading.className = isBody
        ? 'text-2xl font-bold tracking-tight mb-6'
        : 'text-xl font-bold tracking-tight mb-4';
      heading.textContent = text;
      element.appendChild(heading);
      this.registerHeading(heading);
    }

    this.renderChildren(source, element, isBody || !text ? outer : { title: text });
    parent.appendChild(element);
  }

  private renderChildren(source: Element, parent: HTMLElement, section: Fb2Section): void {
    for (const child of Array.from(source.children)) {
      const tag = tagOf(child);
      const container = CONTAINER_TAGS[tag];
      if (tag === 'section') {
        this.renderSection(child, parent, section);
      } else if (tag === 'title') {
        // The title of a section is its heading; a poem has a title of its own.
        if (tagOf(source) !== 'section' && tagOf(source) !== 'body') {
          this.renderChildren(child, parent, section);
        }
      } else if (tag === 'empty-line') {
        const spacer = document.createElement('div');
        spacer.className = 'h-4';
        parent.appendChild(spacer);
      } else if (tag === 'image') {
        this.appendImage(child, parent);
      } else if (tag === 'table') {
        this.renderTable(child, parent, section);
      } else if (container) {
        const element = document.createElement(container.tag);
        element.className = container.className;
        this.renderChildren(child, element, section);
        parent.appendChild(element);
      } else if (tag in PARAGRAPH_TAGS || child.children.length === 0) {
        this.renderParagraph(child, parent, section);
      } else {
        this.renderChildren(child, parent, section);
      }
    }
  }

  private renderParagraph(source: Element, parent: HTMLElement, section: Fb2Section): void {
    const paragraph = document.createElement('p');
    paragraph.className = `${PARAGRAPH_CLASS} ${PARAGRAPH_TAGS[tagOf(source)] ?? ''}`.trim();
    this.appendInline(source, paragraph);
    parent.appendChild(paragraph);
    this.addBlock(paragraph, section, this.savedParagraphNumbers.get(source) ?? []);
  }

  private renderTable(source: Element, parent: HTMLElement, section: Fb2Section): void {
    const table = document.createElement('table');
    source.querySelectorAll('tr').forEach((sourceRow) => {
      const row = table.insertRow();
      for (const sourceCell of Array.from(sourceRow.children)) {
        const cell = document.createElement(tagOf(sourceCell) === 'th' ? 'th' : 'td');
        cell.className = 'border border-zinc-300 px-2 py-1 align-top';
        this.appendInline(sourceCell, cell);
        row.appendChild(cell);
      }
    });
    const block = document.createElement('div');
    block.className = 'fb2-paragraph overflow-x-auto text-[length:inherit] leading-[inherit]';
    block.appendChild(table);
    parent.appendChild(block);
    this.addBlock(block, section, []);
  }

  private addBlock(element: HTMLElement, section: Fb2Section, savedNumbers: number[]): void {
    this.registerBlock(element, savedNumbers);
    this.blockSections.push(section);
  }

  /** Copies text with its formatting. Nodes are created one by one, never from an HTML string. */
  private appendInline(source: Element, target: HTMLElement): void {
    source.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
        target.appendChild(document.createTextNode(child.textContent ?? ''));
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;

      const element = child as Element;
      const tag = tagOf(element);
      const htmlTag = INLINE_TAGS[tag];
      if (tag === 'image') {
        this.appendImage(element, target);
      } else if (htmlTag) {
        const formatted = document.createElement(htmlTag);
        this.appendInline(element, formatted);
        target.appendChild(formatted);
      } else {
        this.appendInline(element, target);
      }
    });
  }

  private appendImage(source: Element, target: HTMLElement): void {
    const url = this.imageUrl(hrefOf(source));
    if (!url) return;
    const image = document.createElement('img');
    image.alt = source.getAttribute('alt') ?? '';
    image.decoding = 'async';
    image.className = 'max-w-full my-4 rounded mx-auto';
    image.src = url;
    target.appendChild(image);
  }

  private imageUrl(id: string): string | null {
    const known = this.imageUrls.get(id);
    if (known !== undefined) return known;

    let url: string | null = null;
    const binary = this.binaries.get(id);
    if (binary) {
      try {
        const decoded = atob((binary.textContent ?? '').replace(/\s/g, ''));
        const bytes = new Uint8Array(decoded.length);
        for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
        const type = binary.getAttribute('content-type') || 'image/jpeg';
        url = URL.createObjectURL(new Blob([bytes], { type }));
      } catch {
        // Damaged image data: show the book without this image.
      }
    }
    this.imageUrls.set(id, url);
    return url;
  }

  protected override chapterTitleAt(index: number): string | null {
    return this.blockSections[index]?.title ?? null;
  }

  protected override chapterStart(index: number): number {
    const section = this.blockSections[index];
    let start = index;
    while (start > 0 && this.blockSections[start - 1] === section) start--;
    return start;
  }

  override destroy(): void {
    this.imageUrls.forEach((url) => {
      if (url) URL.revokeObjectURL(url);
    });
    this.imageUrls.clear();
    this.blockSections = [];
    super.destroy();
  }
}

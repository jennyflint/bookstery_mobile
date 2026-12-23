import { describe, it, expect, beforeEach } from 'vitest';
import JSZip from 'jszip';
import { Fb2Engine } from '~/services/engines/Fb2Engine';

describe('Fb2Engine', () => {
  let engine: Fb2Engine;
  let container: HTMLElement;

  const sampleFb2Xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <description>
    <title-info>
      <book-title>Test Bookstery Book</book-title>
      <author><first-name>Taras</first-name><last-name>Shevchenko</last-name></author>
    </title-info>
  </description>
  <body>
    <section>
      <title><p>Chapter One</p></title>
      <p>This is the first paragraph with <strong>bold text</strong>.</p>
      <p>This is the second paragraph with <em>italic text</em>.</p>
    </section>
  </body>
</FictionBook>`;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    engine = new Fb2Engine();
  });

  it('should parse XML and render semantic HTML elements with deterministic paragraph IDs', async () => {
    await engine.init(container, sampleFb2Xml);

    const heading = container.querySelector('h2');
    expect(heading).not.toBeNull();
    expect(heading?.textContent).toBe('Chapter One');

    const paragraphs = container.querySelectorAll('p.fb2-paragraph');
    expect(paragraphs.length).toBe(2);

    expect(paragraphs[0].id).toBe('fb2-p-0');
    expect(paragraphs[1].id).toBe('fb2-p-1');
    expect(paragraphs[0].innerHTML).toContain('<strong>bold text</strong>');
    expect(paragraphs[1].innerHTML).toContain('<em>italic text</em>');
  });

  it('renders escaped markup in FB2 text as plain text instead of HTML', async () => {
    const xml = sampleFb2Xml.replace(
      '<p>This is the second paragraph with <em>italic text</em>.</p>',
      '<p>if (a &lt; b) &lt;img src=x onerror="alert(1)"&gt;</p>',
    );
    await engine.init(container, xml);

    const paragraph = container.querySelector('#fb2-p-1');
    expect(paragraph?.textContent).toBe('if (a < b) <img src=x onerror="alert(1)">');
    expect(paragraph?.querySelector('img')).toBeNull();
  });

  describe('text for the AI features', () => {
    const filler = 'word '.repeat(300);
    const nestedXml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook><body>
  <section>
    <title><p>Part I</p></title>
    <section><title><p>One</p></title><p>First ${filler}</p></section>
    <section><title><p>Two</p></title><p>Second ${filler}</p><p>Second end</p></section>
    <section><title><p>Three</p></title><p>Third chapter spoiler</p></section>
  </section>
</body></FictionBook>`;

    it('returns the previous chapter without repeating the whole part', async () => {
      await engine.init(container, nestedXml);
      // Paragraphs 0-3 belong to the part, then every chapter is rendered on its own.
      await engine.goTo('fb2-p-5');
      const recap = await engine.getRecapText();
      expect(recap?.title).toBe('One');
      expect(recap?.text).toContain('First');
      expect(recap?.text).not.toContain('Second');
      expect(recap?.text).not.toContain('spoiler');
    });

    it('never includes text after the reading position', async () => {
      await engine.init(container, nestedXml);
      await engine.goTo('fb2-p-1');
      const recap = await engine.getRecapText();
      expect(recap?.text).toContain('First');
      expect(recap?.text).not.toContain('spoiler');
    });

    it('returns the text near the reading position, not the start of the book', async () => {
      await engine.init(container, nestedXml);
      await engine.goTo('fb2-p-6');
      expect(engine.getVisibleText()).toContain('Second end');
      expect(engine.getVisibleText()).not.toContain('First');
    });
  });

  describe('book content', () => {
    const wrap = (body: string) => `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns:l="http://www.w3.org/1999/xlink" xmlns:xlink="http://www.w3.org/1999/xlink"><body>${body}</body>
<binary id="pic.png" content-type="image/png">iVBORw0KGgo=</binary></FictionBook>`;

    it('shows the text of nested sections once and keeps old positions working', async () => {
      await engine.init(
        container,
        wrap(`<section><title><p>Part</p></title>
          <section><title><p>One</p></title><p>Alpha</p></section>
          <section><title><p>Two</p></title><p>Beta</p></section>
        </section>`),
      );

      const texts = Array.from(container.querySelectorAll('p')).map((p) => p.textContent);
      expect(texts).toEqual(['Alpha', 'Beta']);

      // Older versions showed the part (0, 1) and then every chapter again (2, 3).
      await engine.goTo('fb2-p-3');
      expect(engine.getCurrentLocation()).toMatchObject({ locator: 'fb2-p-1', chapterTitle: 'Two' });
      await engine.goTo('fb2-p-2');
      expect(engine.getCurrentLocation().chapterTitle).toBe('One');

      engine.setHighlights([
        {
          id: 'old',
          book_id: 'b',
          format: 'fb2',
          locator: 'fb2-p-3',
          blockId: 'fb2-p-3',
          selected_text: 'Beta',
          color: 'green',
          note: null,
          created_at: 1,
          updated_at: 1,
        },
      ]);
      expect(container.querySelector('#fb2-p-1 mark')?.textContent).toBe('Beta');
    });

    it('shows verses, their author, tables and images', async () => {
      await engine.init(
        container,
        wrap(`<section>
          <epigraph><p>Motto</p><text-author>Sage</text-author></epigraph>
          <image xlink:href="#pic.png"/>
          <poem><stanza><v>Line one</v><v>Line two</v></stanza><text-author>Poet</text-author></poem>
          <table><tr><th>Name</th><td>Value</td></tr></table>
          <p>Text <image l:href="#pic.png"/></p>
        </section>`),
      );

      const text = container.textContent ?? '';
      for (const part of ['Motto', 'Sage', 'Line one', 'Line two', 'Poet', 'Name', 'Value']) {
        expect(text).toContain(part);
      }
      expect(container.querySelectorAll('img')).toHaveLength(2);
      const ids = Array.from(container.querySelectorAll('.fb2-paragraph')).map((p) => p.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('decodes a zipped book with the encoding from its header', async () => {
      const zip = new JSZip();
      const [before, after] = wrap('<section><p>#</p></section>')
        .replace('utf-8', 'windows-1251')
        .split('#');
      const encoder = new TextEncoder();
      // "Привіт" in windows-1251
      const word = [0xcf, 0xf0, 0xe8, 0xe2, 0xb3, 0xf2];
      zip.file(
        'book.fb2',
        new Uint8Array([...encoder.encode(before), ...word, ...encoder.encode(after)]),
      );
      await engine.init(container, await zip.generateAsync({ type: 'uint8array' }));
      expect(container.querySelector('p')?.textContent).toBe('Привіт');
    });

    it('reads aloud from the current position and follows repeated phrases', async () => {
      await engine.init(
        container,
        wrap('<section><p>Yes.</p><p>Middle.</p><p>Yes.</p><p>End.</p></section>'),
      );
      await engine.goTo('fb2-p-1');
      expect(engine.getCurrentPageText()).toBe('Middle.\nYes.\nEnd.');

      engine.highlightTtsSentence('Yes.', 1);
      expect(container.querySelector('.tts-active-span')?.id).toBe('fb2-p-2');
    });
  });

  it('should navigate to specific paragraph locator', async () => {
    await engine.init(container, sampleFb2Xml);

    await engine.goTo('fb2-p-1');
    const location = engine.getCurrentLocation();
    expect(location.locator).toBeDefined();
    expect(location.currentPage).toBeDefined();
    expect(location.totalPages).toBeGreaterThanOrEqual(1);
    expect(location.chapterTitle).toBe('Chapter One');
  });

  it('should calculate virtual pages and support numeric page navigation', async () => {
    // Generate FB2 XML with 25 paragraphs
    const manyParagraphs = Array.from({ length: 25 }, (_, i) => `<p>Paragraph content ${i}</p>`).join('\n');
    const multiPageFb2Xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <description><title-info><book-title>Multi-page FB2</book-title></title-info></description>
  <body>
    <section>
      <title><p>Chapter One: Beginning</p></title>
      ${manyParagraphs}
    </section>
  </body>
</FictionBook>`;

    await engine.init(container, multiPageFb2Xml);

    const initialLoc = engine.getCurrentLocation();
    expect(initialLoc.totalPages).toBeGreaterThan(1);
    expect(initialLoc.currentPage).toBe(1);
    expect(initialLoc.chapterTitle).toBe('Chapter One: Beginning');

    // Navigate to page 3
    await engine.goTo('3');
    const page3Loc = engine.getCurrentLocation();
    expect(page3Loc.currentPage).toBe(3);
    expect(page3Loc.progressPercentage).toBeGreaterThan(0);

    // Percentage navigation
    await engine.goTo('100%');
    const endLoc = engine.getCurrentLocation();
    expect(endLoc.progressPercentage).toBe(100);
  });

  it('should throw an error on invalid XML structure', async () => {
    const invalidXml = '<FictionBook><unclosed>';
    await expect(engine.init(container, invalidXml)).rejects.toThrow('FB2 XML Parsing Error');
  });

  it('should cleanup DOM on destroy', async () => {
    await engine.init(container, sampleFb2Xml);
    engine.destroy();
    expect(container.innerHTML).toBe('');
  });

  it('should render highlight marks in paragraphs when setHighlights is called', async () => {
    await engine.init(container, sampleFb2Xml);

    engine.setHighlights([
      {
        id: 'hl-fb2-1',
        book_id: 'b-fb2',
        format: 'fb2',
        locator: 'fb2-p-0',
        selected_text: 'first paragraph',
        color: 'green',
        note: null,
        created_at: 1000,
        updated_at: 1000,
      },
    ]);

    const mark = container.querySelector('mark[data-highlight-id="hl-fb2-1"]');
    expect(mark).not.toBeNull();
    expect(mark?.textContent).toBe('first paragraph');
  });
});

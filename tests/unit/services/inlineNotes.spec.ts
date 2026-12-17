import { describe, it, expect, beforeEach } from 'vitest';
import {
  INLINE_NOTE_CLASS,
  INLINE_NOTE_ID_ATTR,
  findInlineNoteId,
  renderInlineNotes,
  truncateNoteText,
} from '../../../app/services/engines/inlineNotes';
import {
  getPdfHighlightPage,
  parsePdfHighlightLocator,
} from '../../../app/services/engines/pdfHighlightLocator';
import type { HighlightRecord } from '../../../app/types/highlight';

const makeHighlight = (overrides: Partial<HighlightRecord> = {}): HighlightRecord => ({
  id: 'hl-1',
  book_id: 'book-1',
  format: 'epub',
  locator: 'epubcfi(/6/4!/4/2,/1:0,/1:5)',
  selected_text: 'Hello',
  color: 'yellow',
  note: 'Remember this',
  created_at: 0,
  updated_at: 0,
  ...overrides,
});

describe('renderInlineNotes', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<p id="p1">Hello world</p><p id="p2">Second paragraph</p>';
  });

  const rangeOf = (id: string): Range => {
    const range = document.createRange();
    const textNode = document.getElementById(id)!.firstChild!;
    range.setStart(textNode, 0);
    range.setEnd(textNode, 5);
    return range;
  };

  it('appends the note as the last child of the paragraph without touching the text', () => {
    renderInlineNotes(document, [{ highlight: makeHighlight(), range: rangeOf('p1') }]);

    const p1 = document.getElementById('p1')!;
    const note = p1.lastElementChild!;
    expect(note.classList.contains(INLINE_NOTE_CLASS)).toBe(true);
    expect(note.getAttribute('data-note')).toBe('Remember this');
    expect(note.getAttribute(INLINE_NOTE_ID_ATTR)).toBe('hl-1');
    // The note text is painted by CSS, so the book text stays unchanged.
    expect(p1.textContent).toBe('Hello world');
    expect(p1.firstChild?.nodeType).toBe(Node.TEXT_NODE);
  });

  it('replaces previous notes and skips highlights without a note', () => {
    renderInlineNotes(document, [{ highlight: makeHighlight(), range: rangeOf('p1') }]);
    renderInlineNotes(document, [
      { highlight: makeHighlight({ id: 'hl-2', note: '  ' }), range: rangeOf('p2') },
    ]);

    expect(document.querySelectorAll(`.${INLINE_NOTE_CLASS}`)).toHaveLength(0);
    expect(document.querySelectorAll('style')).toHaveLength(1);
  });

  it('finds the highlight id from a click inside a note', () => {
    renderInlineNotes(document, [{ highlight: makeHighlight(), range: rangeOf('p2') }]);
    const note = document.querySelector(`.${INLINE_NOTE_CLASS}`);
    expect(findInlineNoteId(note)).toBe('hl-1');
    expect(findInlineNoteId(document.getElementById('p1'))).toBeNull();
  });
});

describe('truncateNoteText', () => {
  it('collapses whitespace and shortens long notes', () => {
    expect(truncateNoteText('a\n b', 10)).toBe('a b');
    expect(truncateNoteText('abcdefghijk', 5)).toBe('abcd…');
  });
});

describe('PDF highlight locators', () => {
  it('reads plain page numbers and JSON locators', () => {
    expect(getPdfHighlightPage('7')).toBe(7);
    expect(getPdfHighlightPage('{"page":3,"nrects":[{"x":0.1,"y":0.2,"w":0.3,"h":0.02}]}')).toBe(3);
    expect(getPdfHighlightPage('{"locator":"12"}')).toBe(12);
    expect(getPdfHighlightPage('epubcfi(/6/4)')).toBeNull();
    expect(getPdfHighlightPage('{broken')).toBeNull();
  });

  it('keeps normalized rects', () => {
    const parsed = parsePdfHighlightLocator('{"page":2,"nrects":[{"x":0.1,"y":0.2,"w":0.3,"h":0.02}]}');
    expect(parsed?.nrects).toEqual([{ x: 0.1, y: 0.2, w: 0.3, h: 0.02 }]);
  });
});

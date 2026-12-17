import { HIGHLIGHT_COLORS } from '../../types/highlight';
import type { HighlightColor, HighlightRecord } from '../../types/highlight';

/** Class of the note elements the reader adds to rendered book content (never to the book file). */
export const INLINE_NOTE_CLASS = 'bks-inline-note';

/** Attribute that carries the owning highlight id on a rendered note element. */
export const INLINE_NOTE_ID_ATTR = 'data-bks-note-id';

const INLINE_NOTE_STYLE_ID = 'bks-inline-note-style';

/** Block-level ancestors a note is attached to, from the most to the least specific. */
const NOTE_ANCHOR_SELECTOR = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, dd, dt, td, th, figcaption, pre';

/** Returns the trimmed note text of a highlight, or null when it has none. */
export function getHighlightNoteText(highlight: Pick<HighlightRecord, 'note'>): string | null {
  const text = highlight.note?.trim();
  return text ? text : null;
}

/** Shortens a note for compact markers (PDF page overlay). */
export function truncateNoteText(text: string, maxLength: number): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > maxLength ? `${singleLine.slice(0, maxLength - 1).trimEnd()}…` : singleLine;
}

/**
 * CSS of the inline note "sticky". The note text is painted by `::before` from `data-note`,
 * so it is never part of `textContent`, `innerText` or a text selection: TTS, AI text,
 * selection offsets and EPUB CFIs keep seeing the original book text only.
 */
export function buildInlineNoteCss(): string {
  const colorRules = (Object.keys(HIGHLIGHT_COLORS) as HighlightColor[])
    .map((name) => {
      const { bg, border } = HIGHLIGHT_COLORS[name];
      return `.${INLINE_NOTE_CLASS}.${INLINE_NOTE_CLASS}--${name} { background-color: ${bg} !important; border-left-color: ${border} !important; }`;
    })
    .join('\n');

  return `
span.${INLINE_NOTE_CLASS} {
  display: block !important;
  margin: 0.35em 0 0.25em !important;
  padding: 0.3em 0.6em !important;
  border-left: 3px solid #CA8A04 !important;
  border-radius: 4px !important;
  background-color: #FEF08A !important;
  color: #1F2937 !important;
  font-size: 0.85em !important;
  font-style: normal !important;
  font-weight: normal !important;
  line-height: 1.4 !important;
  text-indent: 0 !important;
  text-align: left !important;
  white-space: pre-wrap !important;
  word-break: break-word !important;
  -webkit-user-select: none !important;
  user-select: none !important;
  cursor: pointer !important;
  break-inside: avoid !important;
}
span.${INLINE_NOTE_CLASS}::before {
  content: "\\270E\\00a0" attr(data-note);
}
${colorRules}
`;
}

/** Adds the inline note stylesheet to a document once. */
export function ensureInlineNoteStyles(doc: Document): void {
  if (!doc.head || doc.getElementById(INLINE_NOTE_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = INLINE_NOTE_STYLE_ID;
  style.textContent = buildInlineNoteCss();
  doc.head.appendChild(style);
}

/** Removes every inline note element previously added to a document. */
export function removeInlineNotes(doc: Document): void {
  doc.querySelectorAll(`.${INLINE_NOTE_CLASS}`).forEach((el) => el.remove());
}

/** Note of a highlight together with the range of the highlighted text in a rendered document. */
export interface InlineNoteAnchor {
  highlight: HighlightRecord;
  range: Range;
}

/**
 * Renders notes after the paragraph that contains the end of each highlight.
 *
 * The note element is appended as the LAST child of that block, so no existing node is
 * split or shifted: positional locators (EPUB CFIs) of every other highlight stay valid.
 */
export function renderInlineNotes(doc: Document, anchors: InlineNoteAnchor[]): void {
  ensureInlineNoteStyles(doc);
  removeInlineNotes(doc);

  const sorted = [...anchors].sort((a, b) => {
    try {
      return a.range.compareBoundaryPoints(Range.START_TO_START, b.range);
    } catch {
      return 0;
    }
  });

  for (const { highlight, range } of sorted) {
    const text = getHighlightNoteText(highlight);
    if (!text) continue;

    const endNode = range.endContainer;
    const endElement = endNode.nodeType === Node.ELEMENT_NODE ? (endNode as Element) : endNode.parentElement;
    const anchor = endElement?.closest(NOTE_ANCHOR_SELECTOR) ?? endElement?.closest('div') ?? doc.body;
    if (!anchor) continue;

    const note = doc.createElement('span');
    note.className = `${INLINE_NOTE_CLASS} ${INLINE_NOTE_CLASS}--${highlight.color}`;
    note.setAttribute(INLINE_NOTE_ID_ATTR, highlight.id);
    note.setAttribute('data-note', text);
    note.setAttribute('role', 'note');
    note.setAttribute('aria-label', text);
    anchor.appendChild(note);
  }
}

/** Returns the highlight id of an inline note under an event target, if any. */
export function findInlineNoteId(target: EventTarget | null): string | null {
  const element = target as Element | null;
  const note = element?.closest?.(`.${INLINE_NOTE_CLASS}`);
  return note?.getAttribute(INLINE_NOTE_ID_ATTR) ?? null;
}

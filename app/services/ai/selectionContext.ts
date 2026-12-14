/** Characters of book text kept on each side of the selection. */
export const SELECTION_CONTEXT_RADIUS = 300;

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Book text around a selection. The sentence of the selection is looked up first, because a
 * single word may occur on the page several times. When the page text does not contain the
 * selection, the sentence is returned, and without it the selection itself.
 */
export function buildSelectionContext(
  pageText: string,
  selectedText: string,
  sentence: string = '',
  radius: number = SELECTION_CONTEXT_RADIUS,
): string {
  const page = normalize(pageText);
  const selection = normalize(selectedText);
  const context = normalize(sentence);

  for (const needle of [context, selection]) {
    const index = needle ? page.indexOf(needle) : -1;
    if (index >= 0) {
      return page
        .slice(Math.max(0, index - radius), index + needle.length + radius)
        .trim();
    }
  }
  return context || selection;
}

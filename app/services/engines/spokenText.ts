/** Blocks around the last spoken one in which the next sentence is searched. */
const SEARCH_WINDOW = 60;

/**
 * Finds the block with a spoken sentence near the last one (`from`), first forwards. The rest of
 * the text is not searched: a short phrase would be found far from the place that is being read.
 */
export function findSpokenBlock(
  blocks: HTMLElement[],
  sentence: string,
  from: number,
): number | null {
  const target = sentence.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!target) return null;

  const candidates: Array<{ index: number; text: string }> = [];
  const collect = (index: number): void => {
    const text = blocks[index]?.textContent;
    if (text) candidates.push({ index, text: text.replace(/\s+/g, ' ').toLowerCase() });
  };
  for (let i = from; i < from + SEARCH_WINDOW; i++) collect(i);
  for (let i = from - 1; i >= Math.max(0, from - SEARCH_WINDOW); i--) collect(i);

  const exact = candidates.find(({ text }) => text.includes(target));
  if (exact) return exact.index;

  // The sentence may cross blocks or contain notes: compare the words.
  const words = target
    .split(' ')
    .map((word) => word.replace(/[.,!?;:«»"'()]/g, ''))
    .filter((word) => word.length > 2);
  if (words.length === 0) return null;
  return candidates.find(({ text }) => words.every((word) => text.includes(word)))?.index ?? null;
}

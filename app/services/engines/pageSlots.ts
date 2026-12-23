/** Index of the page that lies on the given line of a scroll container, or -1 without pages. */
export function findSlotIndexAt(slots: HTMLElement[], line: number): number {
  let low = 0;
  let high = slots.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    const slot = slots[middle];
    if (slot && slot.offsetTop + slot.offsetHeight >= line) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return slots.length > 0 ? low : -1;
}

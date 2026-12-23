import { describe, expect, it } from 'vitest';
import { findSlotIndexAt } from '~/services/engines/pageSlots';
import { findSpokenBlock } from '~/services/engines/spokenText';

function slot(offsetTop: number, offsetHeight: number): HTMLElement {
  return { offsetTop, offsetHeight } as HTMLElement;
}

function paragraph(text: string): HTMLElement {
  const element = document.createElement('p');
  element.textContent = text;
  return element;
}

describe('findSlotIndexAt', () => {
  const slots = [slot(0, 100), slot(120, 100), slot(240, 300)];

  it('finds the page on the line', () => {
    expect(findSlotIndexAt(slots, 50)).toBe(0);
    expect(findSlotIndexAt(slots, 130)).toBe(1);
    expect(findSlotIndexAt(slots, 500)).toBe(2);
  });

  it('takes the next page in a gap and the last one after the end', () => {
    expect(findSlotIndexAt(slots, 110)).toBe(1);
    expect(findSlotIndexAt(slots, 9_000)).toBe(2);
    expect(findSlotIndexAt([], 10)).toBe(-1);
  });
});

describe('findSpokenBlock', () => {
  const blocks = ['Yes.', 'He went home.', 'Yes.', 'It was late  and\ndark.'].map(paragraph);

  it('prefers the text after the last spoken block', () => {
    expect(findSpokenBlock(blocks, 'Yes.', 1)).toBe(2);
    expect(findSpokenBlock(blocks, 'Yes.', 3)).toBe(2);
  });

  it('ignores whitespace and case, and returns null for an unknown sentence', () => {
    expect(findSpokenBlock(blocks, 'it was late and dark.', 0)).toBe(3);
    expect(findSpokenBlock(blocks, 'Something else entirely', 0)).toBeNull();
    expect(findSpokenBlock(blocks, '  ', 0)).toBeNull();
  });
});

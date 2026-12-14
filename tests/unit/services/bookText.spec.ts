import { describe, it, expect, vi } from 'vitest';
import {
  MAX_RECAP_CHARS,
  MIN_RECAP_CHARS,
  buildChapterRecap,
  buildPagesRecap,
  extractBlockText,
} from '~/services/engines/bookText';
import { buildSelectionContext } from '~/services/ai/selectionContext';

const long = (word: string): string => `${word} `.repeat(MIN_RECAP_CHARS).trim();

describe('extractBlockText', () => {
  it('separates blocks, collapses whitespace and skips styles', () => {
    const root = document.createElement('div');
    root.innerHTML = '<style>p{}</style><h1>One</h1><p>Two\n   <b>three</b></p><p>Four</p>';
    expect(extractBlockText(root)).toBe('One\nTwo three\nFour');
  });
});

describe('buildChapterRecap', () => {
  it('takes only the nearest chapter when it is long enough', async () => {
    const recap = await buildChapterRecap(
      [
        { title: 'Two', text: long('two') },
        { title: 'One', text: long('one') },
      ],
      () => ({ title: 'Three', text: 'current' }),
    );
    expect(recap).toEqual({ title: 'Two', text: long('two') });
  });

  it('adds the read part of the first chapter after short front matter', async () => {
    const recap = await buildChapterRecap([{ title: 'Cover', text: 'Title page' }], () => ({
      title: 'One',
      text: 'It began.',
    }));
    expect(recap).toEqual({ title: 'One', text: 'Title page\n\nIt began.' });
  });

  it('keeps the end of a long chapter', async () => {
    const recap = await buildChapterRecap(
      [{ title: 'One', text: `${'start '.repeat(MAX_RECAP_CHARS)}finale` }],
      () => ({ title: null, text: '' }),
    );
    expect(recap?.text.length).toBeLessThanOrEqual(MAX_RECAP_CHARS);
    expect(recap?.text.endsWith('finale')).toBe(true);
  });

  it('returns null without any text', async () => {
    expect(await buildChapterRecap([], () => ({ title: 'One', text: ' ' }))).toBeNull();
  });
});

describe('buildPagesRecap', () => {
  it('joins the ten pages before the current one in reading order', async () => {
    const readPage = vi.fn(async (page: number) => `page${page}`);
    const recap = await buildPagesRecap(15, readPage);
    expect(recap?.title).toBe('pp. 5-14');
    expect(recap?.text.startsWith('page5\n\npage6')).toBe(true);
    expect(recap?.text.endsWith('page14')).toBe(true);
  });

  it('uses the first page itself and returns null for scans', async () => {
    expect(await buildPagesRecap(1, async () => 'first')).toEqual({ title: 'p. 1', text: 'first' });
    expect(await buildPagesRecap(3, async () => '')).toBeNull();
  });
});

describe('buildSelectionContext', () => {
  const page = 'He sat on the river bank. Later she went to the\n bank for money. The end.';

  it('finds the occurrence that belongs to the selected sentence', () => {
    expect(buildSelectionContext(page, 'bank', 'Later she went to the bank for money.', 5)).toBe(
      'ank. Later she went to the bank for money. The',
    );
  });

  it('falls back to the sentence, then to the selection', () => {
    expect(buildSelectionContext('', 'bank', 'The bank closed.')).toBe('The bank closed.');
    expect(buildSelectionContext('', ' bank ')).toBe('bank');
  });
});

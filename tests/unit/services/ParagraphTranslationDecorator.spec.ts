import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TranslationRequestError } from '../../../app/services/translation/TranslationService';
import {
  ParagraphTranslationDecorator,
  PARAGRAPH_TRANSLATION_UI_ATTR,
  getParagraphText,
} from '../../../app/services/translation/ParagraphTranslationDecorator';

const labels = {
  translate: 'Translate',
  hide: 'Hide',
  loading: 'Loading',
  error: 'Error',
  rateLimited: 'RateLimited',
  offline: 'Offline',
  openedExternally: 'OpenedExternally',
  close: 'Close',
};

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect;

const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 5));
};

/** Fakes layout: paragraph `index` occupies y = top..top+100 and its first line is 20px high. */
function layoutParagraph(p: HTMLElement, top: number): void {
  p.getBoundingClientRect = () => rect(20, top, 300, 100);
  p.getClientRects = () => [rect(20, top, 300, 100)] as unknown as DOMRectList;
  (p as HTMLElement & { __top: number }).__top = top;
}

describe('ParagraphTranslationDecorator (single floating button)', () => {
  let host: HTMLElement;
  let paragraphs: HTMLElement[];
  let originalElementsFromPoint: typeof document.elementsFromPoint;
  let originalCreateRange: typeof document.createRange;

  beforeEach(() => {
    host = document.createElement('div');
    host.innerHTML =
      '<p id="a">The quick brown fox jumps over the lazy dog.</p>' +
      '<p id="b">Another paragraph that starts on screen.</p>';
    document.body.appendChild(host);
    host.getBoundingClientRect = () => rect(0, 0, 360, 600);
    paragraphs = Array.from(host.querySelectorAll<HTMLElement>('p'));
    layoutParagraph(paragraphs[0]!, -50); // Started above the screen.
    layoutParagraph(paragraphs[1]!, 60); // First paragraph starting on screen.

    originalElementsFromPoint = document.elementsFromPoint;
    originalCreateRange = document.createRange;
    document.elementsFromPoint = ((_x: number, y: number) => {
      const hit = paragraphs.find((p) => {
        const top = (p as HTMLElement & { __top: number }).__top;
        return y >= top && y < top + 100;
      });
      return hit ? [hit, host] : [host];
    }) as typeof document.elementsFromPoint;
    document.createRange = (() => {
      let target: HTMLElement | null = null;
      return {
        selectNodeContents: (node: HTMLElement) => {
          target = node;
        },
        setStartBefore: (node: Node) => {
          target = node.parentElement;
        },
        setEndAfter: () => undefined,
        getClientRects: () => {
          const top = (target as HTMLElement & { __top: number }).__top;
          return [rect(20, top, 280, 20)];
        },
      } as unknown as Range;
    }) as typeof document.createRange;
  });

  afterEach(() => {
    document.elementsFromPoint = originalElementsFromPoint;
    document.createRange = originalCreateRange;
    host.remove();
  });

  it('renders exactly one button, next to the first paragraph starting on screen', () => {
    const decorator = new ParagraphTranslationDecorator(vi.fn(), labels);
    decorator.attach(host);
    decorator.update();

    const buttons = host.querySelectorAll('[data-testid="paragraph-translate-button"]');
    expect(buttons.length).toBe(1);
    const button = buttons[0] as HTMLElement;
    expect(button.style.display).toBe('inline-flex');
    // First line of #b: top 60, height 20 → centered 28px button at top 56.
    expect(button.style.top).toBe('56px');
    // Right edge of #b is 320 → button sits in the right margin (+4px gap).
    expect(button.style.left).toBe('324px');
    decorator.detach();
  });

  it('translates the current paragraph and toggles it without re-requesting', async () => {
    const translate = vi.fn().mockResolvedValue('Інший абзац');
    const decorator = new ParagraphTranslationDecorator(translate, labels);
    decorator.attach(host);
    decorator.update();

    const button = host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!;
    button.click();
    await flush();

    expect(translate).toHaveBeenCalledWith('Another paragraph that starts on screen.');
    const block = host.querySelector<HTMLElement>('#b [data-bks-tr-block]')!;
    expect(block.querySelector('[data-bks-tr-text]')!.textContent).toBe('Інший абзац');
    expect(button.getAttribute('aria-label')).toBe('Hide');
    expect(getParagraphText(paragraphs[1]!)).toBe('Another paragraph that starts on screen.');

    button.click();
    await flush();
    expect(block.style.display).toBe('none');
    expect(translate).toHaveBeenCalledTimes(1);
    decorator.detach();
  });

  it('shows an error message when translation fails', async () => {
    const decorator = new ParagraphTranslationDecorator(
      vi.fn().mockRejectedValue(new Error('offline')),
      labels,
    );
    decorator.attach(host);
    decorator.update();

    host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!.click();
    await flush();
    expect(host.querySelector('#b [data-bks-tr-text]')!.textContent).toBe('Error');
    decorator.detach();
  });

  it.each([
    [new TranslationRequestError(429), 'RateLimited'],
    [new TranslationRequestError(503), 'Error (HTTP 503)'],
    [new TypeError('Failed to fetch'), 'RateLimited'],
    [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'Offline'],
  ])('explains the failure reason (%s)', async (failure, expected) => {
    const decorator = new ParagraphTranslationDecorator(vi.fn().mockRejectedValue(failure), labels);
    decorator.attach(host);
    decorator.update();

    host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!.click();
    await flush();
    expect(host.querySelector('#b [data-bks-tr-text]')!.textContent).toBe(expected);
    decorator.detach();
  });

  describe('rate-limit fallback to the Google Translate app', () => {
    const makeFallback = (rateLimited = false) => {
      let limited = rateLimited;
      return {
        isRateLimited: vi.fn(() => limited),
        markRateLimited: vi.fn(() => {
          limited = true;
        }),
        openExternal: vi.fn().mockResolvedValue(undefined),
      };
    };
    const clickTranslate = async (): Promise<void> => {
      host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!.click();
      await flush();
    };

    it('starts the cooldown and opens the translator when Google rate-limits', async () => {
      const fallback = makeFallback();
      const translate = vi.fn().mockRejectedValue(new TranslationRequestError(429));
      const decorator = new ParagraphTranslationDecorator(translate, labels, 'below', fallback);
      decorator.attach(host);
      decorator.update();

      await clickTranslate();
      expect(fallback.markRateLimited).toHaveBeenCalledTimes(1);
      expect(fallback.openExternal).toHaveBeenCalledWith('Another paragraph that starts on screen.');
      expect(host.querySelector('#b [data-bks-tr-text]')!.textContent).toBe('OpenedExternally');

      // Next tap during the cooldown never reaches the API.
      await clickTranslate();
      expect(translate).toHaveBeenCalledTimes(1);
      expect(fallback.openExternal).toHaveBeenCalledTimes(2);
      decorator.detach();
    });

    it('treats a blocked fetch while online as a rate limit', async () => {
      const fallback = makeFallback();
      const decorator = new ParagraphTranslationDecorator(
        vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
        labels,
        'below',
        fallback,
      );
      decorator.attach(host);
      decorator.update();

      await clickTranslate();
      expect(fallback.markRateLimited).toHaveBeenCalled();
      expect(fallback.openExternal).toHaveBeenCalled();
      decorator.detach();
    });

    it('skips the API entirely while the cooldown is active', async () => {
      const fallback = makeFallback(true);
      const translate = vi.fn();
      const decorator = new ParagraphTranslationDecorator(translate, labels, 'below', fallback);
      decorator.attach(host);
      decorator.update();

      await clickTranslate();
      expect(translate).not.toHaveBeenCalled();
      expect(fallback.openExternal).toHaveBeenCalledTimes(1);
      decorator.detach();
    });

    it('does not fall back for other server errors', async () => {
      const fallback = makeFallback();
      const decorator = new ParagraphTranslationDecorator(
        vi.fn().mockRejectedValue(new TranslationRequestError(500)),
        labels,
        'below',
        fallback,
      );
      decorator.attach(host);
      decorator.update();

      await clickTranslate();
      expect(fallback.openExternal).not.toHaveBeenCalled();
      expect(host.querySelector('#b [data-bks-tr-text]')!.textContent).toBe('Error (HTTP 500)');
      decorator.detach();
    });
  });

  it('does not let the button click bubble to reader tap handlers', () => {
    const decorator = new ParagraphTranslationDecorator(vi.fn().mockResolvedValue('x'), labels);
    const onHostClick = vi.fn();
    host.addEventListener('click', onHostClick);
    decorator.attach(host);
    decorator.update();

    host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!.click();
    expect(onHostClick).not.toHaveBeenCalled();
    decorator.detach();
  });

  it('closes the translation with the × button without bubbling to the reader', async () => {
    const translate = vi.fn().mockResolvedValue('Інший абзац');
    const decorator = new ParagraphTranslationDecorator(translate, labels);
    const onHostClick = vi.fn();
    host.addEventListener('click', onHostClick);
    decorator.attach(host);
    decorator.update();

    const button = host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!;
    button.click();
    await flush();

    const block = host.querySelector<HTMLElement>('#b [data-bks-tr-block]')!;
    block.querySelector<HTMLElement>('[data-bks-tr-close]')!.click();
    expect(block.style.display).toBe('none');
    expect(button.getAttribute('aria-label')).toBe('Translate');
    expect(onHostClick).not.toHaveBeenCalled();

    // Re-opening reuses the cached translation.
    button.click();
    await flush();
    expect(block.style.display).toBe('block');
    expect(translate).toHaveBeenCalledTimes(1);
    decorator.detach();
  });

  it('keeps the button visible and follows the paragraph while scrolling', async () => {
    const decorator = new ParagraphTranslationDecorator(vi.fn(), labels);
    decorator.attach(host);
    decorator.update();
    const button = host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!;
    expect(button.style.top).toBe('56px');

    // Content scrolls up by 30px.
    layoutParagraph(paragraphs[0]!, -80);
    layoutParagraph(paragraphs[1]!, 30);
    document.dispatchEvent(new Event('scroll'));
    expect(button.style.display).toBe('inline-flex');

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(button.style.display).toBe('inline-flex');
    expect(button.style.top).toBe('26px');
    decorator.detach();
  });

  it('places the translation above the paragraph text when configured', async () => {
    const decorator = new ParagraphTranslationDecorator(
      vi.fn().mockResolvedValue('Інший абзац'),
      labels,
      'above',
    );
    decorator.attach(host);
    decorator.update();
    host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!.click();
    await flush();

    const p = paragraphs[1]!;
    const first = p.firstElementChild as HTMLElement;
    expect(first.hasAttribute(PARAGRAPH_TRANSLATION_UI_ATTR)).toBe(true);
    expect(first.querySelector('[data-bks-tr-text]')!.textContent).toBe('Інший абзац');
    // Paragraph siblings are untouched and the original text is still intact.
    expect(host.children[1]).toBe(p);
    expect(getParagraphText(p)).toBe('Another paragraph that starts on screen.');
    decorator.detach();
  });

  it('places the translation below the paragraph text by default', async () => {
    const decorator = new ParagraphTranslationDecorator(vi.fn().mockResolvedValue('x'), labels);
    decorator.attach(host);
    decorator.update();
    host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!.click();
    await flush();

    const last = paragraphs[1]!.lastElementChild as HTMLElement;
    expect(last.hasAttribute(PARAGRAPH_TRANSLATION_UI_ATTR)).toBe(true);
    decorator.detach();
  });

  it('removes the button and injected translations on detach', async () => {
    const decorator = new ParagraphTranslationDecorator(vi.fn().mockResolvedValue('x'), labels);
    decorator.attach(host);
    decorator.update();
    host.querySelector<HTMLElement>('[data-testid="paragraph-translate-button"]')!.click();
    await flush();

    decorator.detach();
    expect(host.querySelector('[data-testid="paragraph-translate-button"]')).toBeNull();
    expect(host.querySelectorAll(`[${PARAGRAPH_TRANSLATION_UI_ATTR}]`).length).toBe(0);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DjvuEngine } from '~/services/engines/DjvuEngine';

const getImageData = vi.fn(() => new ImageData(4, 4));
const getPage = vi.fn(async (page: number) => ({
  getWidth: () => 400,
  getHeight: () => 600,
  getImageData,
  getText: () => `Text of page ${page}`,
}));

vi.mock('~/services/engines/DjvuParser', () => ({
  isDjVuBuffer: () => true,
  parseDjVuDocument: async () => ({
    getPagesQuantity: () => 30,
    getPagesSizes: () => Array.from({ length: 30 }, () => ({ width: 400, height: 600, dpi: 100 })),
    getPage,
  }),
}));

vi.stubGlobal(
  'ImageData',
  class {
    constructor(
      readonly width: number,
      readonly height: number,
    ) {}
  },
);

describe('DjvuEngine pages', () => {
  let engine: DjvuEngine;
  let container: HTMLElement;

  beforeEach(async () => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.replaceChildren(container);
    engine = new DjvuEngine();
    engine.setPaginationMode('buttons');
    await engine.init(container, new Uint8Array(8), '3');
  });

  it('releases the canvas of the previous page', async () => {
    const previous = container.querySelector('canvas');
    expect(previous?.width).toBeGreaterThan(0);
    await engine.next();
    expect(previous?.width).toBe(0);
    expect(container.querySelectorAll('canvas')).toHaveLength(1);
    expect(engine.getCurrentPageText()).toBe('Text of page 4');
  });

  it('does not decode a page twice', async () => {
    engine.resetZoom();
    await engine.goTo('3');
    expect(getImageData).toHaveBeenCalledTimes(1);
  });

  it('decodes only the last page of quick turns', async () => {
    getImageData.mockClear();
    await Promise.all([engine.goTo('4'), engine.goTo('5'), engine.goTo('6')]);
    expect(getImageData).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLElement>('.djvu-page-slot')?.dataset.pageNumber).toBe('6');
  });

  it('stops when the reader was closed during the opening', async () => {
    const closed = new DjvuEngine();
    const onLocationChange = vi.fn();
    closed.onLocationChange = onLocationChange;
    const opening = closed.init(document.createElement('div'), new Uint8Array(8), '1');
    closed.destroy();
    await opening;
    expect(onLocationChange).not.toHaveBeenCalled();
  });
});

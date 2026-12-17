import type { PdfHighlightLocator, PdfNormalizedRect } from '../../types/highlight';

const TEXT_LAYER_SELECTOR = '.pdf-text-layer, .textLayer';

/** Parses a PDF highlight locator: JSON (`{ page, nrects }`) or a plain page number. */
export function parsePdfHighlightLocator(locator: string | null | undefined): PdfHighlightLocator | null {
  if (!locator) return null;
  const trimmed = locator.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object') return null;
      const record = parsed as Partial<PdfHighlightLocator> & { locator?: unknown };
      const page =
        typeof record.page === 'number'
          ? record.page
          : typeof record.locator === 'string'
            ? parseInt(record.locator, 10)
            : NaN;
      if (!Number.isFinite(page)) return null;
      return {
        page,
        nrects: Array.isArray(record.nrects) ? record.nrects : undefined,
        rects: Array.isArray(record.rects) ? record.rects : undefined,
        bounds: Array.isArray(record.bounds) ? record.bounds : undefined,
      };
    } catch {
      return null;
    }
  }
  const page = parseInt(trimmed, 10);
  return Number.isFinite(page) ? { page } : null;
}

/** 1-based page of a PDF highlight, or null when the locator has none. */
export function getPdfHighlightPage(locator: string | null | undefined): number | null {
  return parsePdfHighlightLocator(locator)?.page ?? null;
}

interface ClientBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Joins the per-glyph-run rects of a selection into one rect per text line. */
function mergeLineBoxes(boxes: ClientBox[]): ClientBox[] {
  const sorted = [...boxes].sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: ClientBox[] = [];
  for (const box of sorted) {
    const height = box.bottom - box.top;
    const line = lines.find((candidate) => {
      const overlap = Math.min(candidate.bottom, box.bottom) - Math.max(candidate.top, box.top);
      const minHeight = Math.min(candidate.bottom - candidate.top, height);
      const gap = Math.max(candidate.left, box.left) - Math.min(candidate.right, box.right);
      return overlap >= minHeight * 0.5 && gap <= Math.max(height, 4) * 1.5;
    });
    if (line) {
      line.left = Math.min(line.left, box.left);
      line.right = Math.max(line.right, box.right);
      line.top = Math.min(line.top, box.top);
      line.bottom = Math.max(line.bottom, box.bottom);
    } else {
      lines.push({ ...box });
    }
  }
  return lines;
}

/**
 * Builds a zoom-independent locator for a selection in a PDF page text layer.
 * Returns null when the selection is not inside a page text layer (e.g. reflow mode).
 */
export function buildPdfSelectionLocator(range: Range, fallbackPage: number): string | null {
  const startNode = range.startContainer;
  const startElement =
    startNode.nodeType === Node.ELEMENT_NODE ? (startNode as Element) : startNode.parentElement;
  const textLayer = startElement?.closest<HTMLElement>(TEXT_LAYER_SELECTOR);
  if (!textLayer) return null;

  const layerRect = textLayer.getBoundingClientRect();
  if (layerRect.width <= 0 || layerRect.height <= 0) return null;

  const pageAttr = textLayer.closest<HTMLElement>('[data-page-number]')?.dataset.pageNumber;
  const parsedPage = pageAttr ? parseInt(pageAttr, 10) : NaN;
  const page = Number.isFinite(parsedPage) ? parsedPage : fallbackPage;

  const boxes: ClientBox[] = [];
  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width < 1 || rect.height < 1) continue;
    // Skip container boxes (the whole layer or most of it) that some engines report.
    if (rect.width * rect.height > layerRect.width * layerRect.height * 0.5) continue;
    const left = Math.max(rect.left, layerRect.left);
    const right = Math.min(rect.right, layerRect.right);
    const top = Math.max(rect.top, layerRect.top);
    const bottom = Math.min(rect.bottom, layerRect.bottom);
    if (right - left < 1 || bottom - top < 1) continue;
    boxes.push({ left, top, right, bottom });
  }
  if (boxes.length === 0) return null;

  const round = (value: number): number => Math.round(value * 10000) / 10000;
  const nrects: PdfNormalizedRect[] = mergeLineBoxes(boxes).map((box) => ({
    x: round((box.left - layerRect.left) / layerRect.width),
    y: round((box.top - layerRect.top) / layerRect.height),
    w: round((box.right - box.left) / layerRect.width),
    h: round((box.bottom - box.top) / layerRect.height),
  }));

  const locator: PdfHighlightLocator = { page, nrects };
  return JSON.stringify(locator);
}

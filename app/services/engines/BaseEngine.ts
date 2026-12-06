import type {
  HighlightRecord,
  ReaderEngineInterface,
  ReaderLocation,
  ReaderPaginationMode,
} from '../../types';

export abstract class BaseEngine implements ReaderEngineInterface {
  protected container: HTMLElement | null = null;
  protected paginationMode: ReaderPaginationMode = 'scroll';
  public onLocationChange?: (location: ReaderLocation) => void;
  protected highlights: HighlightRecord[] = [];
  protected onHighlightClickCallback?: (highlight: HighlightRecord) => void;

  protected location: ReaderLocation = {
    locator: '1',
    progressPercentage: 0,
  };

  setHighlights(
    highlights: HighlightRecord[],
    onHighlightClick?: (highlight: HighlightRecord) => void,
  ): void {
    this.highlights = highlights;
    this.onHighlightClickCallback = onHighlightClick;
  }

  abstract init(
    container: HTMLElement,
    data: Uint8Array | ArrayBuffer | string | Blob,
    initialLocator?: string,
  ): Promise<void>;
  abstract goTo(locator: string): Promise<void>;

  /** Default highlight navigation: resolve the stored locator and delegate to goTo(). */
  async goToHighlight(highlight: HighlightRecord): Promise<void> {
    const locator = BaseEngine.resolveHighlightLocator(highlight.locator);
    if (locator) {
      await this.goTo(locator);
    }
  }

  /** Unwraps JSON-encoded locators (e.g. PDF `{ page, rects }`) into a plain navigable locator. */
  protected static resolveHighlightLocator(locator: string | null | undefined): string {
    if (!locator) return '';
    const trimmed = locator.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object') {
          const record = parsed as { page?: unknown; locator?: unknown };
          if (typeof record.page === 'number') return String(record.page);
          if (typeof record.locator === 'string') return record.locator;
        }
      } catch {
        // Not JSON - use the raw value below.
      }
    }
    return trimmed;
  }
  abstract next(): Promise<void>;
  abstract prev(): Promise<void>;

  setPaginationMode(mode: ReaderPaginationMode): void | Promise<void> {
    this.paginationMode = mode === 'buttons' ? 'paginated' : mode;
  }

  setFontSize(_size: number): void | Promise<void> {
    // Default no-op for engines that don't need font resizing
  }

  async setZoom(_scale: number): Promise<void> {
    // Default no-op for non-canvas engines
  }

  getZoom(): number {
    return 1.0;
  }

  resetZoom(): void {
    // Default no-op for non-canvas engines
  }

  getCurrentLocation(): ReaderLocation {
    return { ...this.location };
  }

  destroy(): void {
    if (this.container) {
      this.container.innerHTML = '';
      this.container = null;
    }
  }
}

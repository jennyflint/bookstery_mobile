import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotesExportModal from '../../../app/components/export/NotesExportModal.vue';
import QuoteCardModal from '../../../app/components/export/QuoteCardModal.vue';
import { NotesExportService } from '../../../app/services/export/NotesExportService';
import { QuoteCardGeneratorService } from '../../../app/services/export/QuoteCardGeneratorService';
import { useHighlightStore } from '../../../app/stores/highlightStore';

vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));

const notesService = NotesExportService.getInstance();
const cardService = QuoteCardGeneratorService.getInstance();

describe('Export dialogs', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(cardService, 'generateCanvas').mockResolvedValue(document.createElement('canvas'));
    setActivePinia(createPinia());
    const store = useHighlightStore();
    store.currentBookId = 'book-1';
    store.isExportModalOpen = true;
    store.isQuoteCardModalOpen = true;
    store.quoteCardOptions = { theme: 'sepia', quoteText: 'Quote', bookTitle: 'Book' };
  });

  const clickNotes = async (button: string) => {
    const wrapper = mount(NotesExportModal);
    await wrapper.find(`[data-testid="${button}"]`).trigger('click');
    await flushPromises();
    return wrapper.find('[data-testid="export-status"]');
  };

  it('says where the notes were saved', async () => {
    vi.spyOn(notesService, 'saveExportedNotes').mockResolvedValue(undefined);

    expect((await clickNotes('download-export-btn')).text()).toBe('export.savedToDownloads');
  });

  it('shows an error instead of success when the notes were not saved', async () => {
    vi.spyOn(notesService, 'saveExportedNotes').mockRejectedValue(new Error('disk full'));

    const status = await clickNotes('download-export-btn');
    expect(status.text()).toBe('export.failed');
    expect(status.classes()).toContain('text-red-700');
  });

  it('shows nothing when the user closed the share dialog', async () => {
    vi.spyOn(notesService, 'shareExportedNotes').mockResolvedValue(false);

    expect((await clickNotes('confirm-export-btn')).exists()).toBe(false);
  });

  it.each([
    ['success', 'quoteCard.savedSuccess'],
    ['failure', 'quoteCard.failed'],
  ])('reports the %s of saving a card', async (result, message) => {
    const save = vi.spyOn(cardService, 'saveToDevice');
    if (result === 'success') {
      save.mockResolvedValue(undefined);
    } else {
      save.mockRejectedValue(new Error('disk full'));
    }

    const wrapper = mount(QuoteCardModal);
    const button = wrapper.findAll('button').find((b) => b.text().includes('saveToGallery'));
    await button!.trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="quote-card-status"]').text()).toBe(message);
  });
});

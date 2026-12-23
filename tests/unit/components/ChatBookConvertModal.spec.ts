import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BookActionMenu from '../../../app/components/library/BookActionMenu.vue';
import ChatBookConvertModal from '../../../app/components/library/ChatBookConvertModal.vue';
import { useAuthStore } from '../../../app/stores/authStore';
import { useChatBookStore } from '../../../app/stores/chatBookStore';
import type { BookFormat, BookRecord } from '../../../app/types';

const book = (format: BookFormat): BookRecord => ({
  id: 'b1',
  title: 'Book',
  author: null,
  format,
  file_path: 'books/b1',
  cover_path: null,
  locator: '',
  progress_percentage: 0,
  total_items: 0,
  last_read_at: 1,
  updated_at: 1,
});
const global = { stubs: { teleport: true } };

describe('convert to chat UI', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('offers the action only for convertible formats and while the backend answers', () => {
    const store = useChatBookStore();
    const has = (format: BookFormat) =>
      mount(BookActionMenu, { props: { isOpen: true, book: book(format) }, global })
        .find('[data-testid="convert-to-chat-action"]')
        .exists();
    expect(has('epub')).toBe(false);
    store.isBackendAvailable = true;
    expect([has('epub'), has('fb2'), has('pdf'), has('mobi')]).toEqual([true, true, false, false]);
  });

  it('starts with the chosen model and the recommended EPUB format', async () => {
    const store = useChatBookStore();
    const start = vi.spyOn(store, 'start').mockResolvedValue();
    useAuthStore().isAuthenticated = true;
    store.openDialog(book('epub'));
    const wrapper = mount(ChatBookConvertModal, { global });

    await wrapper.find('[data-testid="chat-book-model-llm"]').setValue();
    await wrapper.find('[data-testid="chat-book-submit"]').trigger('click');
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b1' }),
      expect.objectContaining({ parserMode: 'llm', outputFormat: 'epub' }),
    );
  });

  it('passes the chosen format', async () => {
    const store = useChatBookStore();
    const start = vi.spyOn(store, 'start').mockResolvedValue();
    useAuthStore().isAuthenticated = true;
    store.openDialog(book('epub'));
    const wrapper = mount(ChatBookConvertModal, { global });

    await wrapper.find('[data-testid="chat-book-format-html"]').setValue();
    await wrapper.find('[data-testid="chat-book-submit"]').trigger('click');
    expect(start).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outputFormat: 'html' }),
    );
  });

  it('asks to sign in first', () => {
    useChatBookStore().openDialog(book('epub'));
    const wrapper = mount(ChatBookConvertModal, { global });
    expect(wrapper.find('[data-testid="chat-book-sign-in"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="chat-book-submit"]').exists()).toBe(false);
  });
});

import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ChatBookJobList from '../../../app/components/library/ChatBookJobList.vue';
import ConversionsPage from '../../../app/pages/conversions.vue';
import { useChatBookStore } from '../../../app/stores/chatBookStore';
import { useLibraryStore } from '../../../app/stores/libraryStore';
import type { BookRecord, ChatBookJob } from '../../../app/types';

const push = vi.fn();
vi.mock('vue-router', () => ({
  useRouter: () => ({ push }),
  useRoute: () => ({ path: '/conversions' }),
}));

const job = (id: string, changes: Partial<ChatBookJob> = {}): ChatBookJob => ({
  id,
  serverId: 's',
  sourceBookId: id,
  sourceTitle: `Book ${id}`,
  resultTitle: `Chat ${id}`,
  parserMode: 'llm',
  outputFormat: 'epub',
  phase: 'processing',
  stage: 'parsing',
  retryKind: null,
  errorKey: null,
  errorDetail: null,
  resultBookId: null,
  createdAt: 1,
  ...changes,
});
const global = { stubs: { NuxtLink: { template: '<a><slot /></a>' }, LanguageSwitcher: true } };

describe('conversions page', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    push.mockReset();
    const library = useLibraryStore();
    library.books = [{ id: 'chat-1', title: 'Chat' } as BookRecord];
    library.isLoading = false;
  });

  it('shows an empty state', () => {
    const wrapper = mount(ConversionsPage, { global });
    expect(wrapper.find('[data-testid="conversions-empty"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="tab-badge-conversions"]').exists()).toBe(false);
  });

  it('groups the jobs and counts the running ones on the tab', () => {
    useChatBookStore().jobs = [
      job('a'),
      job('b', { phase: 'uploading', stage: null }),
      job('c', { phase: 'failed', errorKey: 'network', retryKind: 'resume' }),
      job('d', { phase: 'done', resultBookId: 'chat-1' }),
    ];
    const wrapper = mount(ConversionsPage, { global });
    const titles = (key: string): string[] =>
      wrapper.findAll(`[data-testid="conversions-${key}"] h3`).map((title) => title.text());

    expect(titles('active')).toEqual(['Book a', 'Book b']);
    expect(titles('failed')).toEqual(['Book c']);
    expect(titles('done')).toEqual(['Book d']);
    expect(wrapper.find('[data-testid="tab-badge-conversions"]').text()).toBe('2');
  });

  it('keeps an opened chat in the history but closes its notice', async () => {
    const store = useChatBookStore();
    store.jobs = [job('d', { phase: 'done', resultBookId: 'chat-1' })];
    const page = mount(ConversionsPage, { global });
    const notices = mount(ChatBookJobList);
    expect(notices.find('li').exists()).toBe(true);

    await page.find('[data-testid="conversion-open"]').trigger('click');
    expect(push).toHaveBeenCalledWith('/reader/chat-1');
    expect(notices.find('li').exists()).toBe(false);
    expect(page.findAll('[data-testid="conversion-card"]')).toHaveLength(1);
  });

  it('does not offer to open a chat deleted from the library', () => {
    useChatBookStore().jobs = [job('d', { phase: 'done', resultBookId: 'gone' })];
    const wrapper = mount(ConversionsPage, { global });
    expect(wrapper.find('[data-testid="conversion-open"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('chatBook.page.bookDeleted');
  });
});

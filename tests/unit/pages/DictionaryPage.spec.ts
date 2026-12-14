import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import DictionaryPage from '../../../app/pages/dictionary.vue';
import { useDictionaryStore } from '../../../app/stores/dictionaryStore';

describe('DictionaryPage', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('renders single vocabulary view without any tab buttons', async () => {
    const store = useDictionaryStore();
    vi.spyOn(store, 'loadAll').mockImplementation(async () => {});
    store.vocabularyWords = [
      {
        id: 1,
        book_id: 'book-1',
        book_title: 'The Great Gatsby',
        word: 'serendipity',
        lemma: null,
        part_of_speech: 'noun',
        phonetic: '/ˌser.ənˈdɪp.ə.ti/',
        translation: 'інтуїтивна прозорливість',
        contextual_definition: 'щасливий випадок',
        general_definition: null,
        synonyms_json: null,
        example_sentence: null,
        context_sentence: 'It was sheer serendipity that they met.',
        created_at: Date.now(),
      },
    ];

    const wrapper = mount(DictionaryPage, {
      global: {
        stubs: {
          NuxtLink: {
            template: '<a><slot /></a>',
          },
          LanguageSwitcher: {
            template: '<div data-testid="language-switcher" />',
          },
        },
        mocks: {
          t: (key: string) => key,
        },
      },
    });

    await flushPromises();

    // Verify there are NO tab switch buttons
    expect(wrapper.find('[data-testid="vocab-tab-btn"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="history-tab-btn"]').exists()).toBe(false);

    // Verify vocabulary card is rendered
    const card = wrapper.find('[data-testid="vocabulary-card"]');
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain('serendipity');
    expect(card.text()).toContain('інтуїтивна прозорливість');
    expect(card.text()).toContain('щасливий випадок');
    expect(card.text()).toContain('The Great Gatsby');
  });

  it('allows searching vocabulary words', async () => {
    const store = useDictionaryStore();
    vi.spyOn(store, 'loadAll').mockImplementation(async () => {});
    store.vocabularyWords = [
      {
        id: 1,
        book_id: null,
        book_title: null,
        word: 'courage',
        lemma: null,
        part_of_speech: null,
        phonetic: null,
        translation: 'мужність',
        contextual_definition: 'мужність',
        general_definition: null,
        synonyms_json: null,
        example_sentence: null,
        context_sentence: null,
        created_at: Date.now(),
      },
      {
        id: 2,
        book_id: null,
        book_title: null,
        word: 'wisdom',
        lemma: null,
        part_of_speech: null,
        phonetic: null,
        translation: 'мудрість',
        contextual_definition: 'мудрість',
        general_definition: null,
        synonyms_json: null,
        example_sentence: null,
        context_sentence: null,
        created_at: Date.now(),
      },
    ];

    const wrapper = mount(DictionaryPage, {
      global: {
        stubs: {
          NuxtLink: { template: '<a><slot /></a>' },
          LanguageSwitcher: { template: '<div />' },
        },
        mocks: {
          t: (key: string) => key,
        },
      },
    });

    await flushPromises();

    const searchInput = wrapper.find('[data-testid="vocab-search-input"]');
    expect(searchInput.exists()).toBe(true);

    await searchInput.setValue('wisdom');
    await flushPromises();

    const cards = wrapper.findAll('[data-testid="vocabulary-card"]');
    expect(cards).toHaveLength(1);
    expect(cards[0].text()).toContain('wisdom');
  });

  it('shows a merged word once with its counter, books and translations', async () => {
    const store = useDictionaryStore();
    vi.spyOn(store, 'loadAll').mockImplementation(async () => {});
    const base = {
      lemma: null,
      part_of_speech: null,
      phonetic: null,
      general_definition: null,
      synonyms_json: null,
      example_sentence: null,
      context_sentence: null,
      created_at: Date.now(),
    };
    store.vocabularyWords = [
      {
        ...base,
        id: 1,
        book_id: 'book-2',
        book_title: 'Book Two',
        word: 'courage',
        translation: 'мужність',
        contextual_definition: 'мужність',
        repeat_count: 3,
        books_json: JSON.stringify([
          { id: 'book-2', title: 'Book Two' },
          { id: 'book-1', title: 'Book One' },
        ]),
        variants_json: JSON.stringify([
          { ...base, translation: 'Mut', contextual_definition: 'Mut', phonetic: '/ˈkərij/' },
        ]),
      },
    ];

    const wrapper = mount(DictionaryPage, {
      global: {
        stubs: {
          NuxtLink: { template: '<a><slot /></a>' },
          LanguageSwitcher: { template: '<div />' },
        },
      },
    });
    await flushPromises();

    expect(wrapper.findAll('[data-testid="vocabulary-card"]')).toHaveLength(1);
    expect(wrapper.find('[data-testid="vocabulary-repeat-count"]').text()).toBe('×3');
    // The primary sense has no transcription, so the one from another sense is shown.
    expect(wrapper.find('[data-testid="vocabulary-phonetic"]').text()).toBe('/ˈkərij/');
    expect(wrapper.findAll('[data-testid="vocabulary-book"]').map((b) => b.text())).toEqual([
      'Book Two',
      'Book One',
    ]);
    expect(wrapper.findAll('[data-testid="vocabulary-translation"]').map((t) => t.text())).toEqual([
      'мужність',
      'Mut',
    ]);
  });

  it('colours the counter by the number of repeats', async () => {
    const store = useDictionaryStore();
    vi.spyOn(store, 'loadAll').mockImplementation(async () => {});
    const counts = [1, 5, 6, 10, 11];
    store.vocabularyWords = counts.map((count, index) => ({
      id: index + 1,
      book_id: null,
      book_title: null,
      word: `word-${count}`,
      lemma: null,
      part_of_speech: null,
      phonetic: null,
      translation: 'переклад',
      contextual_definition: 'переклад',
      general_definition: null,
      synonyms_json: null,
      example_sentence: null,
      context_sentence: null,
      created_at: Date.now() - index,
      repeat_count: count,
    }));

    const wrapper = mount(DictionaryPage, {
      global: {
        stubs: { NuxtLink: true, LanguageSwitcher: true },
        mocks: { t: (key: string) => key },
      },
    });
    await flushPromises();

    const colours = wrapper
      .findAll('[data-testid="vocabulary-repeat-count"]')
      .map((badge) => badge.classes().find((name) => name.startsWith('bg-')));
    expect(colours).toEqual([
      'bg-green-100',
      'bg-green-100',
      'bg-lime-200',
      'bg-lime-200',
      'bg-red-100',
    ]);
  });

  it('handles word deletion', async () => {
    const store = useDictionaryStore();
    vi.spyOn(store, 'loadAll').mockImplementation(async () => {});
    store.vocabularyWords = [
      {
        id: 42,
        book_id: null,
        book_title: null,
        word: 'deleteMe',
        lemma: null,
        part_of_speech: null,
        phonetic: null,
        translation: 'видалиМене',
        contextual_definition: 'видалиМене',
        general_definition: null,
        synonyms_json: null,
        example_sentence: null,
        context_sentence: null,
        created_at: Date.now(),
      },
    ];

    const deleteSpy = vi.spyOn(store, 'deleteVocabularyWord').mockResolvedValue();

    const wrapper = mount(DictionaryPage, {
      global: {
        stubs: {
          NuxtLink: { template: '<a><slot /></a>' },
          LanguageSwitcher: { template: '<div />' },
        },
        mocks: {
          t: (key: string) => key,
        },
      },
    });

    await flushPromises();

    const deleteBtn = wrapper.find('button[title="dictionary.delete"]');
    expect(deleteBtn.exists()).toBe(true);

    await deleteBtn.trigger('click');
    expect(deleteSpy).toHaveBeenCalledWith(42);
  });

  it('shows the language between the word and its transcription', async () => {
    const store = useDictionaryStore();
    vi.spyOn(store, 'loadAll').mockImplementation(async () => {});
    store.vocabularyWords = [
      {
        id: 1,
        book_id: null,
        book_title: null,
        word: 'Haus',
        lemma: null,
        part_of_speech: null,
        phonetic: '/haʊs/',
        translation: 'дім',
        contextual_definition: 'дім',
        general_definition: null,
        synonyms_json: null,
        example_sentence: null,
        context_sentence: null,
        created_at: 1,
        source_lang: 'de',
        target_lang: 'uk',
      },
    ];
    const wrapper = mount(DictionaryPage, {
      global: { stubs: { NuxtLink: true, LanguageSwitcher: true, AppTabBar: true } },
    });
    await flushPromises();

    const name = new Intl.DisplayNames([useI18n().locale.value], { type: 'language' }).of('de')!;
    const label = `[${name.charAt(0).toUpperCase()}${name.slice(1)}]`;
    expect(wrapper.find('[data-testid="vocabulary-language"]').text()).toBe(label);
    const text = wrapper.find('[data-testid="vocabulary-card"]').text();
    expect(text.indexOf('Haus')).toBeLessThan(text.indexOf(label));
    expect(text.indexOf(label)).toBeLessThan(text.indexOf('/haʊs/'));
  });
});

import type {
  VocabularyBookRef,
  VocabularySense,
  VocabularyTranslationGroup,
  VocabularyWordRecord,
} from '../../types/ai';

/** Comparison key of a word: case and whitespace differences are ignored. */
export function normalizeVocabularyWord(text: string | null | undefined): string {
  return (text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function parseList<T>(json: string | null | undefined): T[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function isSameBook(a: VocabularyBookRef, b: VocabularyBookRef): boolean {
  if (a.id && b.id) return a.id === b.id;
  const title = normalizeVocabularyWord(a.title);
  return title !== '' && title === normalizeVocabularyWord(b.title);
}

function uniqueBooks(books: VocabularyBookRef[]): VocabularyBookRef[] {
  const result: VocabularyBookRef[] = [];
  for (const book of books) {
    const known = result.find((item) => isSameBook(item, book));
    if (known) {
      known.id = known.id || book.id;
      known.title = known.title || book.title;
    } else {
      result.push({ ...book });
    }
  }
  return result;
}

/** All books the word was added from. Records saved before merging only have `book_id`. */
export function getVocabularyBooks(record: VocabularyWordRecord): VocabularyBookRef[] {
  const books = parseList<VocabularyBookRef>(record.books_json);
  if (record.book_id || record.book_title) {
    books.push({ id: record.book_id, title: record.book_title });
  }
  return uniqueBooks(books);
}

function toSense(record: VocabularyWordRecord): VocabularySense {
  return {
    lemma: record.lemma,
    part_of_speech: record.part_of_speech,
    phonetic: record.phonetic,
    translation: record.translation,
    contextual_definition: record.contextual_definition,
    general_definition: record.general_definition,
    synonyms_json: record.synonyms_json,
    example_sentence: record.example_sentence,
    context_sentence: record.context_sentence,
    created_at: record.created_at,
    source_lang: record.source_lang ?? null,
    target_lang: record.target_lang ?? null,
  };
}

/** The primary sense of a record followed by the other saved ones. */
export function getVocabularySenses(record: VocabularyWordRecord): VocabularySense[] {
  return [toSense(record), ...parseList<VocabularySense>(record.variants_json)];
}

/** The transcription of the newest sense that has one; not every source provides it. */
export function getVocabularyPhonetic(record: VocabularyWordRecord): string | null {
  return getVocabularySenses(record).find((sense) => sense.phonetic)?.phonetic ?? null;
}

const DETAIL_FIELDS = [
  'lemma',
  'part_of_speech',
  'phonetic',
  'general_definition',
  'synonyms_json',
  'example_sentence',
  'context_sentence',
  'source_lang',
  'target_lang',
] as const;

/** The definition, unless it merely repeats the translation. */
function ownDefinition(sense: VocabularySense): string {
  const definition = normalizeVocabularyWord(sense.contextual_definition);
  return definition === normalizeVocabularyWord(sense.translation) ? '' : definition;
}

/** True when `other` holds nothing that `sense` does not already have. */
function covers(sense: VocabularySense, other: VocabularySense): boolean {
  if (normalizeVocabularyWord(sense.translation) !== normalizeVocabularyWord(other.translation)) {
    return false;
  }
  const definition = ownDefinition(other);
  if (definition && definition !== ownDefinition(sense)) return false;
  return DETAIL_FIELDS.every(
    (field) =>
      !other[field] || normalizeVocabularyWord(other[field]) === normalizeVocabularyWord(sense[field]),
  );
}

/** Drops senses that add no information, keeping the given (newest first) order. */
function compactSenses(senses: VocabularySense[]): VocabularySense[] {
  let result: VocabularySense[] = [];
  for (const sense of senses) {
    if (result.some((kept) => covers(kept, sense))) continue;
    const position = result.findIndex((kept) => covers(sense, kept));
    if (position === -1) {
      result.push(sense);
    } else {
      result[position] = sense;
      result = result.filter((kept, index) => index === position || !covers(sense, kept));
    }
  }
  return result;
}

/**
 * Merges records of the same word into one without losing data: repeat counters are summed,
 * books are united and every distinct translation is kept. The newest translation becomes
 * the primary one; the id and spelling come from the earliest record.
 */
export function mergeVocabularyRecords(
  records: [VocabularyWordRecord, ...VocabularyWordRecord[]],
): VocabularyWordRecord {
  // Reversed first so that, with equal timestamps, the later record counts as newer.
  const newestFirst = [...records].reverse().sort((a, b) => b.created_at - a.created_at);
  const newest = newestFirst[0]!;
  const oldest = newestFirst[newestFirst.length - 1]!;

  const [primary, ...variants] = compactSenses(
    newestFirst.flatMap(getVocabularySenses).sort((a, b) => b.created_at - a.created_at),
  );
  const books = uniqueBooks(newestFirst.flatMap(getVocabularyBooks));
  const latestBook = newestFirst.find((record) => record.book_id || record.book_title);

  return {
    ...primary!,
    id: oldest.id,
    word: oldest.word,
    book_id: latestBook?.book_id ?? null,
    book_title: latestBook?.book_title ?? null,
    created_at: newest.created_at,
    repeat_count: records.reduce((sum, record) => sum + (record.repeat_count || 1), 0),
    books_json: books.length ? JSON.stringify(books) : null,
    variants_json: variants.length ? JSON.stringify(variants) : null,
  };
}

/** Groups records by normalized word and returns only the groups that need merging. */
export function findDuplicateVocabularyGroups(
  records: VocabularyWordRecord[],
): [VocabularyWordRecord, ...VocabularyWordRecord[]][] {
  const groups = new Map<string, [VocabularyWordRecord, ...VocabularyWordRecord[]]>();
  for (const record of records) {
    const key = normalizeVocabularyWord(record.word);
    const group = groups.get(key);
    if (group) {
      group.push(record);
    } else {
      groups.set(key, [record]);
    }
  }
  return Array.from(groups.values()).filter((group) => group.length > 1);
}

/** Saved senses grouped by translation, so each distinct translation is listed once. */
export function getVocabularyTranslations(
  record: VocabularyWordRecord,
): VocabularyTranslationGroup[] {
  const groups = new Map<string, VocabularyTranslationGroup>();
  for (const sense of getVocabularySenses(record)) {
    const key = normalizeVocabularyWord(sense.translation);
    const group = groups.get(key) ?? {
      translation: sense.translation,
      definitions: [],
      contexts: [],
    };
    groups.set(key, group);

    if (ownDefinition(sense) && !group.definitions.includes(sense.contextual_definition)) {
      group.definitions.push(sense.contextual_definition);
    }
    if (sense.context_sentence && !group.contexts.includes(sense.context_sentence)) {
      group.contexts.push(sense.context_sentence);
    }
  }
  return Array.from(groups.values());
}

/** True when the query occurs in the word or in any of its saved senses. */
export function matchesVocabularySearch(record: VocabularyWordRecord, query: string): boolean {
  const q = normalizeVocabularyWord(query);
  if (!q) return true;
  const texts = [
    record.word,
    ...getVocabularySenses(record).flatMap((sense) => [
      sense.translation,
      sense.contextual_definition,
      sense.lemma,
      sense.general_definition,
    ]),
  ];
  return texts.some((text) => normalizeVocabularyWord(text).includes(q));
}

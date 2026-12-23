export const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT,
  format TEXT NOT NULL CHECK (format IN ('pdf', 'epub', 'fb2', 'mobi', 'djvu')),
  file_path TEXT NOT NULL,
  cover_path TEXT,
  locator TEXT NOT NULL,
  progress_percentage REAL NOT NULL DEFAULT 0.0,
  total_items INTEGER NOT NULL DEFAULT 0,
  last_read_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  pinned_at INTEGER DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS sync_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL,
  locator TEXT NOT NULL,
  progress_percentage REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'synced', 'failed'))
);

CREATE TABLE IF NOT EXISTS dictionary_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT,
  source_text TEXT NOT NULL,
  translated_text TEXT NOT NULL,
  source_lang TEXT,
  target_lang TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_session (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  email TEXT,
  display_name TEXT,
  last_sync_at INTEGER,
  drive_folder_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_books_updated_at ON books(updated_at);
CREATE INDEX IF NOT EXISTS idx_books_pinned ON books(is_pinned DESC, pinned_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status);
CREATE INDEX IF NOT EXISTS idx_dictionary_created ON dictionary_history(created_at);

CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS book_collection (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, collection_id)
);

CREATE INDEX IF NOT EXISTS idx_book_collection_book ON book_collection(book_id);
CREATE INDEX IF NOT EXISTS idx_book_collection_collection ON book_collection(collection_id);

CREATE TABLE IF NOT EXISTS highlights (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  format TEXT NOT NULL CHECK (format IN ('pdf', 'epub', 'fb2', 'mobi', 'djvu')),
  locator TEXT NOT NULL,
  selected_text TEXT NOT NULL,
  color TEXT NOT NULL CHECK (color IN ('yellow', 'green', 'pink', 'blue', 'purple')),
  note TEXT DEFAULT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_highlights_book ON highlights(book_id, created_at DESC);
`;

/** Exact highlight position columns (block identity and character offsets). */
export const HIGHLIGHT_POSITION_COLUMNS: ReadonlyArray<readonly [string, 'TEXT' | 'INTEGER']> = [
  ['block_id', 'TEXT'],
  ['part_type', 'TEXT'],
  ['start_offset', 'INTEGER'],
  ['end_offset', 'INTEGER'],
  ['context_sentence', 'TEXT'],
];

export const MIGRATION_ADD_HIGHLIGHT_POSITION_COLUMNS: string[] = HIGHLIGHT_POSITION_COLUMNS.map(
  ([name, type]) => `ALTER TABLE highlights ADD COLUMN ${name} ${type} DEFAULT NULL;`,
);

export const MIGRATION_ADD_PINNED_COLUMNS = [
  'ALTER TABLE books ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1));',
  'ALTER TABLE books ADD COLUMN pinned_at INTEGER DEFAULT NULL;',
  'CREATE INDEX IF NOT EXISTS idx_books_pinned ON books(is_pinned DESC, pinned_at DESC);',
];

export const SCHEMA_SCAN_DIRECTORIES = `
CREATE TABLE IF NOT EXISTS scan_directories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uri TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_scanned_at INTEGER DEFAULT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scan_directories_active ON scan_directories(is_active);

CREATE TABLE IF NOT EXISTS scanner_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_scan_on_startup INTEGER NOT NULL DEFAULT 1 CHECK (auto_scan_on_startup IN (0, 1)),
  scan_subdirectories INTEGER NOT NULL DEFAULT 1 CHECK (scan_subdirectories IN (0, 1)),
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO scanner_settings (id, auto_scan_on_startup, scan_subdirectories, updated_at)
VALUES (1, 1, 1, 0);
`;

export const SCHEMA_AI = `
CREATE TABLE IF NOT EXISTS llm_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  provider TEXT NOT NULL DEFAULT 'openai' CHECK (provider IN ('openai', 'google', 'anthropic', 'custom')),
  api_key TEXT DEFAULT NULL,
  base_url TEXT DEFAULT NULL,
  model_id TEXT NOT NULL DEFAULT 'gpt-4o-mini',
  temperature REAL NOT NULL DEFAULT 0.5,
  max_tokens INTEGER NOT NULL DEFAULT 1000,
  is_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_enabled IN (0, 1)),
  target_language TEXT DEFAULT '',
  custom_system_prompt TEXT DEFAULT NULL,
  custom_prompts_json TEXT DEFAULT NULL,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO llm_settings (id, provider, api_key, base_url, model_id, temperature, max_tokens, is_enabled, target_language, updated_at)
VALUES (1, 'openai', NULL, NULL, 'gpt-4o-mini', 0.5, 1000, 0, '', 0);

CREATE TABLE IF NOT EXISTS ai_cache (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  prompt_type TEXT NOT NULL CHECK (prompt_type IN ('explain', 'character', 'tldr', 'dictionary', 'ping', 'chat')),
  response_text TEXT NOT NULL,
  model_used TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_cache_book ON ai_cache(book_id, prompt_type);
`;

export const SCHEMA_AI_CHAT = `
CREATE TABLE IF NOT EXISTS ai_chat_messages (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  context_snippet TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_chat_book ON ai_chat_messages(book_id, created_at ASC);
`;

export const SCHEMA_VOCABULARY = `
CREATE TABLE IF NOT EXISTS vocabulary_words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
  book_title TEXT,
  word TEXT NOT NULL,
  lemma TEXT,
  part_of_speech TEXT,
  phonetic TEXT,
  translation TEXT NOT NULL,
  contextual_definition TEXT NOT NULL,
  general_definition TEXT,
  synonyms_json TEXT,
  example_sentence TEXT,
  context_sentence TEXT,
  created_at INTEGER NOT NULL,
  repeat_count INTEGER NOT NULL DEFAULT 1,
  books_json TEXT DEFAULT NULL,
  variants_json TEXT DEFAULT NULL,
  source_lang TEXT DEFAULT NULL,
  target_lang TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_vocab_created ON vocabulary_words(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vocab_book ON vocabulary_words(book_id);
`;

/** Leitner spaced-repetition state; a word without a row is new and due at once. */
export const SCHEMA_VOCABULARY_REVIEWS = `
CREATE TABLE IF NOT EXISTS vocabulary_reviews (
  word_id INTEGER PRIMARY KEY REFERENCES vocabulary_words(id) ON DELETE CASCADE,
  box INTEGER NOT NULL DEFAULT 0,
  due_at INTEGER NOT NULL,
  last_reviewed_at INTEGER DEFAULT NULL,
  correct_count INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_vocab_reviews_due ON vocabulary_reviews(due_at);
`;

/** Columns that let one row stand for every time the same word was added. */
export const MIGRATION_ADD_VOCABULARY_MERGE_COLUMNS = [
  'ALTER TABLE vocabulary_words ADD COLUMN repeat_count INTEGER NOT NULL DEFAULT 1;',
  'ALTER TABLE vocabulary_words ADD COLUMN books_json TEXT DEFAULT NULL;',
  'ALTER TABLE vocabulary_words ADD COLUMN variants_json TEXT DEFAULT NULL;',
];

/** Languages of a word and its translation; null for words saved before they were stored. */
export const MIGRATION_ADD_VOCABULARY_LANGUAGE_COLUMNS = [
  'ALTER TABLE vocabulary_words ADD COLUMN source_lang TEXT DEFAULT NULL;',
  'ALTER TABLE vocabulary_words ADD COLUMN target_lang TEXT DEFAULT NULL;',
];

/** Every column added after the first release of its table. */
export const COLUMN_MIGRATIONS: string[] = [
  'ALTER TABLE user_session ADD COLUMN drive_folder_id TEXT;',
  'ALTER TABLE books ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1));',
  'ALTER TABLE books ADD COLUMN pinned_at INTEGER DEFAULT NULL;',
  'ALTER TABLE books ADD COLUMN file_size INTEGER DEFAULT NULL;',
  'ALTER TABLE books ADD COLUMN file_hash TEXT DEFAULT NULL;',
  "ALTER TABLE llm_settings ADD COLUMN target_language TEXT DEFAULT '';",
  'ALTER TABLE llm_settings ADD COLUMN custom_system_prompt TEXT DEFAULT NULL;',
  'ALTER TABLE llm_settings ADD COLUMN custom_prompts_json TEXT DEFAULT NULL;',
  ...MIGRATION_ADD_VOCABULARY_MERGE_COLUMNS,
  ...MIGRATION_ADD_VOCABULARY_LANGUAGE_COLUMNS,
  ...MIGRATION_ADD_HIGHLIGHT_POSITION_COLUMNS,
];

/** Minimal SQLite connection surface used by the migrations. */
interface MigrationDb {
  query: (statement: string, values?: unknown[]) => Promise<{ values?: unknown[] }>;
  execute: (statements: string, transaction?: boolean) => Promise<unknown>;
}

/** Names of the columns of every table, or null when they cannot be read. */
async function readTableColumns(db: MigrationDb): Promise<Map<string, Set<string>> | null> {
  try {
    const result = await db.query(
      "SELECT m.name AS table_name, c.name AS column_name FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table';",
    );
    const rows = (result.values ?? []) as Array<{ table_name?: string; column_name?: string }>;
    const columns = new Map<string, Set<string>>();
    for (const { table_name: table, column_name: column } of rows) {
      if (table && column) {
        columns.set(table, (columns.get(table) ?? new Set()).add(column));
      }
    }
    return columns;
  } catch {
    return null;
  }
}

/**
 * Runs only the `ALTER TABLE ... ADD COLUMN` statements whose column is missing. Trying all of
 * them on every start would cost a bridge call, a transaction and a native exception each.
 */
export async function addMissingColumns(
  db: MigrationDb,
  statements: string[],
  { existingTablesOnly = false }: { existingTablesOnly?: boolean } = {},
): Promise<void> {
  const columns = await readTableColumns(db);
  for (const statement of statements) {
    const [, table = '', column = ''] = /ALTER TABLE (\w+) ADD COLUMN (\w+)/.exec(statement) ?? [];
    const tableColumns = columns?.get(table);
    if (tableColumns?.has(column) || (existingTablesOnly && !tableColumns)) {
      continue;
    }
    try {
      await db.execute(statement);
    } catch {
      // The column already exists (when the existing ones could not be read).
    }
  }
}

/**
 * Rebuilds a table inside a single transaction with foreign keys disabled.
 *
 * `PRAGMA foreign_keys` is a no-op inside a transaction, and capacitor-sqlite wraps every
 * `execute()` in one by default, so the pragma must be sent with `transaction = false`.
 * Otherwise `DROP TABLE` runs an implicit DELETE that cascades into child tables
 * (highlights, collections, AI cache and chat history).
 */
async function rebuildTableWithoutForeignKeys(db: MigrationDb, statements: string): Promise<void> {
  await db.execute('PRAGMA foreign_keys = OFF;', false);
  try {
    await db.execute(statements, true);
  } finally {
    await db.execute('PRAGMA foreign_keys = ON;', false);
  }
}

export async function migrateFormatCheckConstraints(db: MigrationDb): Promise<void> {
  try {
    const booksMaster = await db.query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'books';");
    const booksSql = (booksMaster.values?.[0] as { sql?: string } | undefined)?.sql || '';
    if (booksSql && !booksSql.includes("'djvu'")) {
      const info = await db.query('PRAGMA table_info(books);');
      const cols = ((info.values as Array<{ name: string }>) || []).map((c) => c.name);
      const hasSize = cols.includes('file_size');
      const hasHash = cols.includes('file_hash');
      const hasPinned = cols.includes('is_pinned');
      const hasPinnedAt = cols.includes('pinned_at');

      const selectCols = [
        'id',
        'title',
        'author',
        'format',
        'file_path',
        'cover_path',
        'locator',
        'progress_percentage',
        'total_items',
        'last_read_at',
        'updated_at',
        hasPinned ? 'is_pinned' : '0 AS is_pinned',
        hasPinnedAt ? 'pinned_at' : 'NULL AS pinned_at',
        hasSize ? 'file_size' : 'NULL AS file_size',
        hasHash ? 'file_hash' : 'NULL AS file_hash',
      ].join(', ');

      await rebuildTableWithoutForeignKeys(
        db,
        `
        DROP TABLE IF EXISTS books_format_mig;
        CREATE TABLE books_format_mig (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          author TEXT,
          format TEXT NOT NULL CHECK (format IN ('pdf', 'epub', 'fb2', 'mobi', 'djvu')),
          file_path TEXT NOT NULL,
          cover_path TEXT,
          locator TEXT NOT NULL,
          progress_percentage REAL NOT NULL DEFAULT 0.0,
          total_items INTEGER NOT NULL DEFAULT 0,
          last_read_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
          pinned_at INTEGER DEFAULT NULL,
          file_size INTEGER DEFAULT NULL,
          file_hash TEXT DEFAULT NULL
        );
        INSERT INTO books_format_mig (id, title, author, format, file_path, cover_path, locator, progress_percentage, total_items, last_read_at, updated_at, is_pinned, pinned_at, file_size, file_hash)
        SELECT ${selectCols} FROM books;
        DROP TABLE books;
        ALTER TABLE books_format_mig RENAME TO books;
        CREATE INDEX IF NOT EXISTS idx_books_updated_at ON books(updated_at);
        CREATE INDEX IF NOT EXISTS idx_books_pinned ON books(is_pinned DESC, pinned_at DESC);
      `,
      );
    }
  } catch (err) {
    console.error('Failed to migrate books format constraint:', err);
  }

  try {
    const hlMaster = await db.query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'highlights';");
    const hlSql = (hlMaster.values?.[0] as { sql?: string } | undefined)?.sql || '';
    if (hlSql && !hlSql.includes("'djvu'")) {
      const info = await db.query('PRAGMA table_info(highlights);');
      const cols = ((info.values as Array<{ name: string }>) || []).map((c) => c.name);
      const positionCols = HIGHLIGHT_POSITION_COLUMNS.map(([name]) => name);
      const selectPositionCols = positionCols
        .map((name) => (cols.includes(name) ? name : `NULL AS ${name}`))
        .join(', ');

      await rebuildTableWithoutForeignKeys(
        db,
        `
        DROP TABLE IF EXISTS highlights_format_mig;
        CREATE TABLE highlights_format_mig (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          format TEXT NOT NULL CHECK (format IN ('pdf', 'epub', 'fb2', 'mobi', 'djvu')),
          locator TEXT NOT NULL,
          selected_text TEXT NOT NULL,
          color TEXT NOT NULL CHECK (color IN ('yellow', 'green', 'pink', 'blue', 'purple')),
          note TEXT DEFAULT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          ${HIGHLIGHT_POSITION_COLUMNS.map(([name, type]) => `${name} ${type} DEFAULT NULL`).join(',\n          ')}
        );
        INSERT INTO highlights_format_mig (id, book_id, format, locator, selected_text, color, note, created_at, updated_at, ${positionCols.join(', ')})
        SELECT id, book_id, format, locator, selected_text, color, note, created_at, updated_at, ${selectPositionCols} FROM highlights;
        DROP TABLE highlights;
        ALTER TABLE highlights_format_mig RENAME TO highlights;
        CREATE INDEX IF NOT EXISTS idx_highlights_book ON highlights(book_id, created_at DESC);
      `,
      );
    }
  } catch (err) {
    console.error('Failed to migrate highlights format constraint:', err);
  }
}

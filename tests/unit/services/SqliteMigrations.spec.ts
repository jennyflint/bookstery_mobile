// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import { SqliteService } from '../../../app/services/database/SqliteService';

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({}),
}));

vi.mock('@capacitor-community/sqlite', () => ({
  CapacitorSQLite: {},
  SQLiteConnection: class {
    async isConnection() {
      return { result: false };
    }
    async createConnection() {
      return holder.db;
    }
  },
}));

/** The part of the Capacitor connection the service uses, backed by a real SQLite engine. */
function createConnection(database: Database) {
  const query = async (sql: string, params: SqlValue[] = []) => {
    const statement = database.prepare(sql);
    statement.bind(params);
    const values: unknown[] = [];
    while (statement.step()) values.push(statement.getAsObject());
    statement.free();
    return { values };
  };
  return {
    // The plugin enables foreign keys on open.
    open: vi.fn(async () => {
      database.exec('PRAGMA foreign_keys = ON;');
    }),
    execute: vi.fn(async (sql: string) => {
      database.exec(sql);
    }),
    query,
    run: async (sql: string, params: SqlValue[] = []) => {
      database.run(sql, params);
      const { values } = await query('SELECT last_insert_rowid() AS id;');
      return { changes: { lastId: (values[0] as { id: number }).id } };
    },
    executeSet: async (set: { statement: string; values: SqlValue[] }[]) => {
      for (const item of set) database.run(item.statement, item.values);
    },
  };
}

/** `books` as the first release created it: no pinned, size or hash columns. */
const FIRST_BOOKS_TABLE = `
  CREATE TABLE books (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT,
    format TEXT NOT NULL CHECK (format IN ('pdf', 'epub', 'fb2')),
    file_path TEXT NOT NULL, cover_path TEXT, locator TEXT NOT NULL,
    progress_percentage REAL NOT NULL DEFAULT 0.0, total_items INTEGER NOT NULL DEFAULT 0,
    last_read_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  INSERT INTO books VALUES ('b1', 'Кобзар', NULL, 'fb2', 'books/b1.fb2', NULL, 'fb2-p-3', 12, 0, 500, 500);
`;

describe('SqliteService native database', () => {
  let database: Database;
  let connection: ReturnType<typeof createConnection>;

  beforeEach(async () => {
    const SQL = await initSqlJs();
    database = new SQL.Database();
    connection = createConnection(database);
    holder.db = connection;
  });

  it('upgrades a database of the first release instead of falling back to browser storage', async () => {
    database.exec(FIRST_BOOKS_TABLE);

    const sqlite = new SqliteService();
    await sqlite.init();

    expect(sqlite.isNativePlatform()).toBe(true);
    const [book] = await sqlite.getAllBooks();
    expect(book).toMatchObject({ id: 'b1', title: 'Кобзар', locator: 'fb2-p-3', is_pinned: 0 });

    await sqlite.upsertBook({ ...book!, id: 'b2', format: 'djvu', file_size: 10, file_hash: 'h' });
    expect((await sqlite.getBookById('b2'))?.file_size).toBe(10);
  });

  it('does not repeat the column migrations once they are done', async () => {
    await new SqliteService().init();
    connection.execute.mockClear();

    await new SqliteService().init();

    const statements = connection.execute.mock.calls.map(([sql]) => sql);
    expect(statements.filter((sql) => sql.startsWith('ALTER TABLE'))).toEqual([]);
  });

  it('opens the database once for callers that ask for it at the same time', async () => {
    const sqlite = new SqliteService();
    await Promise.all([sqlite.init(), sqlite.init(), sqlite.init()]);
    expect(connection.open).toHaveBeenCalledTimes(1);
  });

  it('moves the dictionary history of a deleted book to the vocabulary', async () => {
    await new SqliteService().init();
    database.exec(`
      INSERT INTO dictionary_history (book_id, source_text, translated_text, source_lang, target_lang, created_at)
      VALUES ('deleted-book', 'courage', 'відвага', 'en', 'uk', 1), (NULL, 'wisdom', 'мудрість', 'en', 'uk', 2);
    `);

    const sqlite = new SqliteService();
    await sqlite.init();

    const words = await sqlite.getVocabularyWords();
    expect(words.map((item) => item.word).sort()).toEqual(['courage', 'wisdom']);
    expect(words.every((item) => item.repeat_count === 1 && item.book_id === null)).toBe(true);
    expect(await sqlite.getDictionaryHistory()).toEqual([]);
  });

  it('changes updated_at only together with the reading position', async () => {
    database.exec(FIRST_BOOKS_TABLE);
    const sqlite = new SqliteService();
    await sqlite.init();

    await sqlite.updateCoverPath('b1', 'cover.webp');
    await sqlite.updateFilePathAndSize('b1', '/storage/emulated/0/Books/b1.fb2', 42);
    expect(await sqlite.getBookById('b1')).toMatchObject({
      cover_path: 'cover.webp',
      file_path: '/storage/emulated/0/Books/b1.fb2',
      file_size: 42,
      updated_at: 500,
    });

    await sqlite.updateReadingPosition('b1', 'fb2-p-9', 30, 900);
    expect((await sqlite.getBookById('b1'))?.updated_at).toBe(900);
  });
});

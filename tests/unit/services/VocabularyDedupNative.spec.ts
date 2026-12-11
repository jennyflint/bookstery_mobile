// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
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
    open: async () => {},
    execute: async (sql: string) => {
      database.exec(sql);
    },
    query,
    run: async (sql: string, params: SqlValue[] = []) => {
      database.run(sql, params);
      const { values } = await query('SELECT last_insert_rowid() AS id;');
      return { changes: { lastId: (values[0] as { id: number }).id } };
    },
    executeSet: async (set: { statement: string; values: SqlValue[] }[]) => {
      database.exec('BEGIN;');
      for (const item of set) database.run(item.statement, item.values);
      database.exec('COMMIT;');
    },
  };
}

describe('vocabulary de-duplication (native SQLite)', () => {
  it('upgrades the old table, merges its duplicates and counts new repeats', async () => {
    const SQL = await initSqlJs();
    const database = new SQL.Database();
    // The table as earlier versions created it.
    database.exec(`
      CREATE TABLE vocabulary_words (
        id INTEGER PRIMARY KEY AUTOINCREMENT, book_id TEXT, book_title TEXT, word TEXT NOT NULL,
        lemma TEXT, part_of_speech TEXT, phonetic TEXT, translation TEXT NOT NULL,
        contextual_definition TEXT NOT NULL, general_definition TEXT, synonyms_json TEXT,
        example_sentence TEXT, context_sentence TEXT, created_at INTEGER NOT NULL
      );
      INSERT INTO vocabulary_words (book_title, word, translation, contextual_definition, created_at)
      VALUES ('Book One', 'Відвага', 'courage', 'courage', 1000),
             ('Book Two', 'відвага ', 'bravery', 'bravery', 2000);
    `);
    holder.db = createConnection(database);

    const sqlite = SqliteService.getInstance();
    await sqlite.init();

    let items = await sqlite.getVocabularyWords();
    expect(items).toHaveLength(1);
    expect(items[0]!.repeat_count).toBe(2);
    expect(items[0]!.variants_json).toContain('courage');
    expect(items[0]!.books_json).toContain('Book One');
    expect(items[0]!.books_json).toContain('Book Two');

    const base = {
      book_id: null,
      book_title: 'Book Three',
      lemma: null,
      part_of_speech: null,
      phonetic: null,
      translation: 'bravery',
      contextual_definition: 'bravery',
      general_definition: null,
      synonyms_json: null,
      example_sentence: null,
      context_sentence: null,
      created_at: 3000,
    };
    // Cyrillic case folding must not depend on SQLite's ASCII-only LOWER().
    const sameId = await sqlite.saveVocabularyWord({ ...base, word: 'ВІДВАГА' });
    const newId = await sqlite.saveVocabularyWord({ ...base, word: 'мудрість' });

    items = await sqlite.getVocabularyWords();
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.id === sameId)!.repeat_count).toBe(3);
    expect(items.find((i) => i.id === newId)!.word).toBe('мудрість');

    await sqlite.deleteVocabularyWord(newId);
    expect(await sqlite.getVocabularyWords()).toHaveLength(1);
  });
});

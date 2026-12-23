import { registerPlugin } from '@capacitor/core';
import type { BackendTokens, BooksterySecureStoragePlugin } from '../../types';

const ACCESS_TOKEN_KEY = 'bookstery_backend_access_token';
const REFRESH_TOKEN_KEY = 'bookstery_backend_refresh_token';

/** In-memory fallback used outside Android: tokens are never written to disk in plain text. */
const memoryStore = new Map<string, string>();

export const BooksterySecureStorage = registerPlugin<BooksterySecureStoragePlugin>(
  'BooksterySecureStorage',
  {
    web: () => ({
      async get({ key }: { key: string }) {
        return { value: memoryStore.get(key) ?? null };
      },
      async set({ key, value }: { key: string; value: string }) {
        memoryStore.set(key, value);
      },
      async remove({ key }: { key: string }) {
        memoryStore.delete(key);
      },
    }),
  },
);

/**
 * Keeps the Bookstery backend tokens in the Android Keystore-backed storage
 * (in memory only on the web). Never use SQLite or localStorage for them.
 */
export class SecureTokenStorage {
  private static instance: SecureTokenStorage | null = null;

  constructor(private readonly plugin: BooksterySecureStoragePlugin = BooksterySecureStorage) {}

  static getInstance(): SecureTokenStorage {
    if (!SecureTokenStorage.instance) {
      SecureTokenStorage.instance = new SecureTokenStorage();
    }
    return SecureTokenStorage.instance;
  }

  async load(): Promise<BackendTokens | null> {
    try {
      const [access, refresh] = await Promise.all([
        this.plugin.get({ key: ACCESS_TOKEN_KEY }),
        this.plugin.get({ key: REFRESH_TOKEN_KEY }),
      ]);
      if (!access.value || !refresh.value) {
        return null;
      }
      return { accessToken: access.value, refreshToken: refresh.value };
    } catch {
      return null;
    }
  }

  async save(tokens: BackendTokens): Promise<void> {
    await this.plugin.set({ key: ACCESS_TOKEN_KEY, value: tokens.accessToken });
    await this.plugin.set({ key: REFRESH_TOKEN_KEY, value: tokens.refreshToken });
  }

  async clear(): Promise<void> {
    await Promise.allSettled([
      this.plugin.remove({ key: ACCESS_TOKEN_KEY }),
      this.plugin.remove({ key: REFRESH_TOKEN_KEY }),
    ]);
  }
}

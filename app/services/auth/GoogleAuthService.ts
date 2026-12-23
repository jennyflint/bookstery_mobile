import { Capacitor, registerPlugin } from '@capacitor/core';
import { GoogleAuth } from '@codetrix-studio/capacitor-google-auth';
import { SqliteService } from '../database/SqliteService';
import type { GoogleUser, UserSession, BooksteryGoogleAuthPlugin } from '../../types';

export const BooksteryGoogleAuth =
  registerPlugin<BooksteryGoogleAuthPlugin>('BooksteryGoogleAuth', {
    web: () => ({
      async initialize() {},
      async signIn() {
        throw new Error('BooksteryGoogleAuth is only available on native platforms');
      },
      async refresh() {
        throw new Error('BooksteryGoogleAuth is only available on native platforms');
      },
      async signOut() {},
      async getIdToken() {
        throw new Error('BooksteryGoogleAuth is only available on native platforms');
      },
    }),
  });

export class GoogleAuthService {
  private static instance: GoogleAuthService | null = null;
  private currentUser: GoogleUser | null = null;
  private isInitialized: boolean = false;
  private sqliteService: SqliteService;
  private nativeAuthPlugin: BooksteryGoogleAuthPlugin;

  constructor(
    sqliteService?: SqliteService,
    nativeAuthPlugin?: BooksteryGoogleAuthPlugin,
  ) {
    this.sqliteService = sqliteService || SqliteService.getInstance();
    this.nativeAuthPlugin = nativeAuthPlugin || BooksteryGoogleAuth;
  }

  static getInstance(nativeAuthPlugin?: BooksteryGoogleAuthPlugin): GoogleAuthService {
    if (!GoogleAuthService.instance) {
      GoogleAuthService.instance = new GoogleAuthService(undefined, nativeAuthPlugin);
    }
    return GoogleAuthService.instance;
  }

  async init(clientId?: string): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    if (Capacitor.isNativePlatform()) {
      try {
        await this.nativeAuthPlugin.initialize();
        this.isInitialized = true;
        return;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`GoogleAuth initialization failed: ${message}`);
      }
    }

    try {
      let resolvedClientId = clientId?.trim();
      if (!resolvedClientId) {
        try {
          const nuxtGlobal = globalThis as unknown as {
            useRuntimeConfig?: () => { public?: { googleWebClientId?: string } };
          };
          if (typeof nuxtGlobal.useRuntimeConfig === 'function') {
            const config = nuxtGlobal.useRuntimeConfig();
            if (
              config?.public?.googleWebClientId &&
              typeof config.public.googleWebClientId === 'string' &&
              config.public.googleWebClientId.trim().length > 0
            ) {
              resolvedClientId = config.public.googleWebClientId.trim();
            }
          }
        } catch {
          // Runtime config might not be available in non-Nuxt contexts (e.g. tests)
        }
      }
      if (!resolvedClientId) {
        const metaEnv = (import.meta as unknown as { env?: Record<string, string> }).env;
        const envVal =
          typeof process !== 'undefined' && process.env?.VITE_GOOGLE_WEB_CLIENT_ID !== undefined
            ? process.env.VITE_GOOGLE_WEB_CLIENT_ID
            : metaEnv?.VITE_GOOGLE_WEB_CLIENT_ID;
        if (envVal && envVal.trim().length > 0) {
          resolvedClientId = envVal.trim();
        }
      }

      const initOptions: {
        scopes: string[];
        grantOfflineAccess: boolean;
        clientId?: string;
      } = {
        scopes: [
          'profile',
          'email',
          'https://www.googleapis.com/auth/drive.file',
          'https://www.googleapis.com/auth/drive.appdata',
        ],
        grantOfflineAccess: true,
      };

      if (resolvedClientId && resolvedClientId.trim().length > 0) {
        initOptions.clientId = resolvedClientId.trim();
      }

      await GoogleAuth.initialize(initOptions);
      this.isInitialized = true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`GoogleAuth initialization failed: ${message}`);
    }
  }

  async signIn(): Promise<GoogleUser> {
    await this.init();
    try {
      const isNative = Capacitor.isNativePlatform();
      const response = isNative
        ? await this.nativeAuthPlugin.signIn()
        : await GoogleAuth.signIn();

      const email = response.email || '';
      const displayName =
        response.name || response.givenName || (email ? email.split('@')[0] : '') || 'Reader';

      let accessToken =
        response.authentication?.accessToken ||
        (response as { accessToken?: string }).accessToken ||
        response.authentication?.idToken ||
        (response as { idToken?: string }).idToken ||
        (response as { serverAuthCode?: string }).serverAuthCode ||
        '';

      if (!accessToken) {
        try {
          const refreshed = isNative
            ? await this.nativeAuthPlugin.refresh()
            : await GoogleAuth.refresh();
          accessToken =
            refreshed?.accessToken ||
            (refreshed as { authentication?: { accessToken?: string } })?.authentication
              ?.accessToken ||
            (refreshed as { idToken?: string })?.idToken ||
            '';
        } catch {
          // Deferred refresh; sign-in still succeeds
        }
      }

      const user: GoogleUser = {
        id: response.id || 'google-user',
        email,
        displayName,
        imageUrl: response.imageUrl || undefined,
        accessToken,
      };

      this.currentUser = user;
      await this.sqliteService.init();
      await this.sqliteService.saveUserSession({
        email: user.email,
        display_name: user.displayName,
        last_sync_at: Date.now(),
      });
      return user;
    } catch (err: unknown) {
      const errorObj = (typeof err === 'object' && err !== null ? err : {}) as {
        message?: string;
        code?: string | number;
      };
      const rawMessage =
        err instanceof Error
          ? err.message
          : errorObj.message
            ? String(errorObj.message)
            : String(err);
      const code =
        errorObj.code !== undefined && errorObj.code !== null
          ? String(errorObj.code)
          : undefined;

      let errorMessage = rawMessage;
      if (!errorMessage.startsWith('Google Sign-In failed')) {
        errorMessage = code
          ? `Google Sign-In failed (code ${code}): ${rawMessage}`
          : `Google Sign-In failed: ${rawMessage}`;
      }

      if (code === '10') {
        if (!errorMessage.includes('DEVELOPER_ERROR')) {
          errorMessage +=
            ' (DEVELOPER_ERROR: check package name and SHA-1 certificate fingerprint in Google Cloud Console)';
        }
      } else if (code === '12500') {
        if (!errorMessage.includes('SIGN_IN_FAILED')) {
          errorMessage +=
            ' (SIGN_IN_FAILED: verify OAuth Consent Screen Test Users and SHA-1)';
        }
      } else if (code === '12501') {
        if (!errorMessage.includes('SIGN_IN_CANCELLED')) {
          errorMessage += ' (SIGN_IN_CANCELLED: user cancelled sign-in)';
        }
      }

      throw new Error(errorMessage);
    }
  }

  restoreUserFromSession(session: UserSession): GoogleUser {
    const email = session.email || '';
    const displayName =
      session.display_name || (email ? email.split('@')[0] : '') || 'Reader';
    const user: GoogleUser = {
      id: 'cached-user',
      email,
      displayName,
      accessToken: '',
    };
    this.currentUser = user;
    return user;
  }

  async silentSignIn(): Promise<GoogleUser | null> {
    await this.init();
    try {
      const isNative = Capacitor.isNativePlatform();
      const response = isNative
        ? await this.nativeAuthPlugin.refresh()
        : await GoogleAuth.refresh();
      const accessToken =
        response?.accessToken ||
        (response as { authentication?: { accessToken?: string } })?.authentication
          ?.accessToken ||
        (response as { idToken?: string })?.idToken ||
        '';

      if (response && accessToken) {
        if (this.currentUser) {
          this.currentUser.accessToken = accessToken;
          return this.currentUser;
        }
        await this.sqliteService.init();
        const session = await this.sqliteService.getUserSession();
        if (session && session.email) {
          this.currentUser = {
            id: 'cached-user',
            email: session.email,
            displayName:
              session.display_name || (session.email ? session.email.split('@')[0] : '') || 'Reader',
            accessToken,
          };
          return this.currentUser;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async getAccessToken(): Promise<string> {
    if (!this.currentUser) {
      throw new Error('User is not authenticated with Google');
    }
    try {
      const isNative = Capacitor.isNativePlatform();
      const refreshed = isNative
        ? await this.nativeAuthPlugin.refresh()
        : await GoogleAuth.refresh();
      const token =
        refreshed?.accessToken ||
        (refreshed as { authentication?: { accessToken?: string } })?.authentication?.accessToken ||
        (refreshed as { idToken?: string })?.idToken;
      if (token) {
        this.currentUser.accessToken = token;
      }
    } catch (err: unknown) {
      console.warn('[GoogleAuthService] Failed to refresh the access token:', err);
    }
    if (!this.currentUser?.accessToken) {
      throw new Error('Google access token is not available');
    }
    return this.currentUser.accessToken;
  }

  /**
   * Returns a Google ID token for the Bookstery backend login. On Android it is issued for
   * `serverClientId` (the Web Client ID); on the web the GoogleAuth plugin already uses it.
   * The Google access token (Drive) is never returned here.
   */
  async getIdToken(serverClientId: string, interactive: boolean = true): Promise<string> {
    await this.init();
    if (Capacitor.isNativePlatform()) {
      const response = await this.nativeAuthPlugin.getIdToken({ serverClientId, interactive });
      if (!response.idToken) {
        throw new Error('Google Sign-In returned no ID token');
      }
      return response.idToken;
    }
    const refreshed = await GoogleAuth.refresh().catch(() => null);
    if (refreshed?.idToken) {
      return refreshed.idToken;
    }
    if (!interactive) {
      throw new Error('Silent Google sign-in failed');
    }
    const user = await GoogleAuth.signIn();
    const idToken = user.authentication?.idToken;
    if (!idToken) {
      throw new Error('Google Sign-In returned no ID token');
    }
    return idToken;
  }

  async signOut(): Promise<void> {
    try {
      if (Capacitor.isNativePlatform()) {
        await this.nativeAuthPlugin.signOut();
      } else {
        await GoogleAuth.signOut();
      }
    } catch {
    } finally {
      this.currentUser = null;
      await this.sqliteService.init();
      await this.sqliteService.resetUserSession();
      await this.sqliteService.setDriveFolderId(null);
    }
  }

  getCurrentUser(): GoogleUser | null {
    return this.currentUser;
  }

  isAuthenticated(): boolean {
    return this.currentUser !== null;
  }
}

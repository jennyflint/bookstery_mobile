import { GoogleAuthService } from '../auth/GoogleAuthService';
import { BackendApiError, BackendHttpClient } from './BackendHttpClient';
import { SecureTokenStorage } from './SecureTokenStorage';
import type { BackendRequest, BackendResponse } from './BackendHttpClient';
import type { BackendTokenResponse, BackendTokens } from '../../types';

/** The user has no valid backend session and it could not be restored. */
export class BackendNotSignedInError extends Error {
  constructor() {
    super('Not signed in to the Bookstery backend');
    this.name = 'BackendNotSignedInError';
  }
}

export interface AuthorizedRequestOptions {
  /** Allows showing the Google account picker. Keep it off for background requests. */
  interactive?: boolean;
}

const LOGOUT_TIMEOUT_MS = 10_000;

/**
 * Bookstery backend session: exchanges a Google ID token for backend tokens,
 * refreshes them and retries requests that failed with 401.
 */
export class BackendAuthService {
  private static instance: BackendAuthService | null = null;

  private googleClientId = '';
  private tokens: BackendTokens | null = null;
  private isLoaded = false;
  /** Incremented on sign-out, so that a login in flight cannot bring the session back. */
  private sessionEpoch = 0;
  /** The refresh token rotates: all renewals share this promise. */
  private renewal: Promise<BackendTokens> | null = null;
  private isRenewalInteractive = false;

  constructor(
    private readonly http: BackendHttpClient = BackendHttpClient.getInstance(),
    private readonly storage: SecureTokenStorage = SecureTokenStorage.getInstance(),
    private readonly google: Pick<
      GoogleAuthService,
      'getIdToken'
    > = GoogleAuthService.getInstance(),
  ) {}

  static getInstance(): BackendAuthService {
    if (!BackendAuthService.instance) {
      BackendAuthService.instance = new BackendAuthService();
    }
    return BackendAuthService.instance;
  }

  configure(googleClientId: string): void {
    this.googleClientId = googleClientId.trim();
  }

  /** Sends a request with the access token; on 401 renews the session and retries once. */
  async request<T>(
    req: BackendRequest,
    { interactive = false }: AuthorizedRequestOptions = {},
  ): Promise<BackendResponse<T>> {
    const tokens = (await this.loadTokens()) ?? (await this.renew(null, interactive));
    try {
      return await this.send<T>(req, tokens);
    } catch (err: unknown) {
      if (!isUnauthorized(err)) {
        throw err;
      }
    }

    const renewed = await this.renew(tokens, interactive);
    try {
      return await this.send<T>(req, renewed);
    } catch (err: unknown) {
      throw isUnauthorized(err) ? new BackendNotSignedInError() : err;
    }
  }

  /** Forgets the session on the device and, when possible, on the server. */
  async signOut(): Promise<void> {
    const tokens = await this.loadTokens();
    this.sessionEpoch++;
    this.tokens = null;
    await this.storage.clear();
    if (!tokens) {
      return;
    }
    try {
      await this.http.request({
        method: 'POST',
        path: '/api/v1/auth/logout',
        headers: bearer(tokens.refreshToken),
        timeoutMs: LOGOUT_TIMEOUT_MS,
      });
    } catch {
      // The device session is gone anyway; the server one expires by itself.
    }
  }

  private async send<T>(req: BackendRequest, tokens: BackendTokens): Promise<BackendResponse<T>> {
    return await this.http.request<T>({
      ...req,
      headers: { ...req.headers, ...bearer(tokens.accessToken) },
    });
  }

  private async loadTokens(): Promise<BackendTokens | null> {
    if (!this.isLoaded) {
      const epoch = this.sessionEpoch;
      const stored = await this.storage.load();
      if (!this.isLoaded && epoch === this.sessionEpoch) {
        this.tokens = stored;
        this.isLoaded = true;
      }
    }
    return this.tokens;
  }

  /** Returns tokens newer than `rejected`, joining a renewal that is already running. */
  private async renew(
    rejected: BackendTokens | null,
    interactive: boolean,
  ): Promise<BackendTokens> {
    if (this.tokens && this.tokens.accessToken !== rejected?.accessToken) {
      return this.tokens;
    }
    if (this.renewal) {
      const joinedInteractive = this.isRenewalInteractive;
      try {
        return await this.renewal;
      } catch (err: unknown) {
        // A silent renewal may fail where the account picker would succeed.
        if (!interactive || joinedInteractive || !(err instanceof BackendNotSignedInError)) {
          throw err;
        }
        return await this.renew(rejected, interactive);
      }
    }

    this.isRenewalInteractive = interactive;
    this.renewal = this.obtainTokens(interactive).finally(() => {
      this.renewal = null;
    });
    return await this.renewal;
  }

  private async obtainTokens(interactive: boolean): Promise<BackendTokens> {
    const epoch = this.sessionEpoch;
    const tokens = (await this.refresh()) ?? (await this.exchangeGoogleToken(interactive));
    if (epoch !== this.sessionEpoch) {
      throw new BackendNotSignedInError();
    }
    this.tokens = tokens;
    try {
      await this.storage.save(tokens);
    } catch (err: unknown) {
      // Still usable until the app restarts; after that Google sign-in restores the session.
      console.warn('[BackendAuthService] Could not store tokens:', err);
    }
    return tokens;
  }

  /** Null when there is nothing to refresh or the server rejected the refresh token. */
  private async refresh(): Promise<BackendTokens | null> {
    if (!this.tokens) {
      return null;
    }
    try {
      const { data } = await this.http.request<BackendTokenResponse>({
        method: 'POST',
        path: '/api/v1/auth/refresh/token',
        headers: bearer(this.tokens.refreshToken),
      });
      return toTokens(data);
    } catch (err: unknown) {
      if (isUnauthorized(err)) {
        return null;
      }
      throw err;
    }
  }

  private async exchangeGoogleToken(interactive: boolean): Promise<BackendTokens> {
    let idToken: string;
    try {
      idToken = await this.google.getIdToken(this.googleClientId, interactive);
    } catch (err: unknown) {
      console.warn('[BackendAuthService] No Google ID token:', err);
      throw new BackendNotSignedInError();
    }
    const { data } = await this.http.request<BackendTokenResponse>({
      method: 'POST',
      path: '/api/v2/auth/mobile/google',
      json: { id_token: idToken },
    });
    return toTokens(data);
  }
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function isUnauthorized(err: unknown): boolean {
  return err instanceof BackendApiError && err.status === 401;
}

function toTokens(data: BackendTokenResponse): BackendTokens {
  return { accessToken: data.access_token, refreshToken: data.refresh_token };
}

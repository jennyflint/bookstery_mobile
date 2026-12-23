import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BackendAuthService,
  BackendNotSignedInError,
} from '../../../app/services/backend/BackendAuthService';
import {
  BackendApiError,
  BackendHttpClient,
} from '../../../app/services/backend/BackendHttpClient';
import type { BackendRequest } from '../../../app/services/backend/BackendHttpClient';
import { SecureTokenStorage } from '../../../app/services/backend/SecureTokenStorage';
import type { BackendTokens } from '../../../app/types';

const REFRESH = '/api/v1/auth/refresh/token';
const EXCHANGE = '/api/v2/auth/mobile/google';
const DATA = { method: 'GET', path: '/data' } as const;

describe('BackendAuthService', () => {
  let stored: BackendTokens | null;
  let validAccess: string;
  let validRefresh: string | null;
  let calls: string[];
  let issued: number;
  let refreshGate: Promise<void>;
  const getIdToken = vi.fn();

  const issue = () => {
    issued++;
    validAccess = `a${issued}`;
    validRefresh = `r${issued}`;
    return { status: 200, data: { access_token: validAccess, refresh_token: validRefresh } };
  };

  const createService = () => {
    const http = new BackendHttpClient();
    vi.spyOn(http, 'request').mockImplementation(async (req: BackendRequest) => {
      calls.push(req.path);
      await Promise.resolve();
      const token = req.headers?.Authorization?.replace('Bearer ', '');
      if (req.path === EXCHANGE) return issue() as never;
      if (req.path === REFRESH) {
        await refreshGate;
        if (token !== validRefresh) throw new BackendApiError(401, null);
        return issue() as never;
      }
      if (token !== validAccess) throw new BackendApiError(401, null);
      return { status: 200, data: 'ok' } as never;
    });
    const storage = new SecureTokenStorage();
    vi.spyOn(storage, 'load').mockImplementation(async () => stored);
    vi.spyOn(storage, 'save').mockImplementation(async (tokens) => {
      stored = tokens;
    });
    vi.spyOn(storage, 'clear').mockImplementation(async () => {
      stored = null;
    });
    return new BackendAuthService(http, storage, { getIdToken });
  };

  beforeEach(() => {
    stored = { accessToken: 'old', refreshToken: 'r0' };
    validAccess = 'a0';
    validRefresh = 'r0';
    calls = [];
    issued = 0;
    refreshGate = Promise.resolve();
    getIdToken.mockReset().mockResolvedValue('google-id-token');
  });

  it('refreshes once for parallel requests, because the refresh token rotates', async () => {
    const service = createService();
    const results = await Promise.all([service.request(DATA), service.request(DATA)]);

    expect(results.map((r) => r.data)).toEqual(['ok', 'ok']);
    expect(calls.filter((path) => path === REFRESH)).toHaveLength(1);
    expect(stored).toEqual({ accessToken: 'a1', refreshToken: 'r1' });
  });

  it('exchanges a Google ID token when the refresh token is rejected', async () => {
    validRefresh = 'other';
    await createService().request(DATA);

    expect(calls).toEqual(['/data', REFRESH, EXCHANGE, '/data']);
    expect(getIdToken).toHaveBeenCalledWith('', false);
  });

  it('reports "not signed in" when Google sign-in fails too', async () => {
    stored = null;
    getIdToken.mockRejectedValue(new Error('cancelled'));
    await expect(createService().request(DATA)).rejects.toBeInstanceOf(BackendNotSignedInError);
  });

  it('opens the account picker for a user action that joined a failed silent renewal', async () => {
    stored = null;
    getIdToken.mockImplementation(async (_id: string, interactive: boolean) => {
      if (!interactive) throw new Error('silent failed');
      return 'google-id-token';
    });
    const service = createService();
    const background = service.request(DATA);
    const userAction = service.request(DATA, { interactive: true });

    await expect(background).rejects.toBeInstanceOf(BackendNotSignedInError);
    await expect(userAction).resolves.toMatchObject({ data: 'ok' });
  });

  it('does not restore the session when a renewal ends after sign-out', async () => {
    let openGate: () => void = () => undefined;
    refreshGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const service = createService();
    const pending = service.request(DATA);
    pending.catch(() => undefined);
    await vi.waitFor(() => expect(calls).toContain(REFRESH));
    await service.signOut();
    openGate();

    await expect(pending).rejects.toBeInstanceOf(BackendNotSignedInError);
    expect(stored).toBeNull();
  });
});

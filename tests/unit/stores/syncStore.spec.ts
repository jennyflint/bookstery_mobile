import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useSyncStore } from '../../../app/stores/syncStore';
import { useAuthStore } from '../../../app/stores/authStore';
import { GoogleAuthService } from '../../../app/services/auth/GoogleAuthService';
import { SqliteService } from '../../../app/services/database/SqliteService';
import { GoogleDriveFolderService } from '../../../app/services/drive/GoogleDriveFolderService';
import { mockGoogleAuth } from '../../mocks/capacitor-plugins';

describe('syncStore', () => {
  let sqliteService: SqliteService;

  beforeEach(async () => {
    setActivePinia(createPinia());
    localStorage.clear();
    vi.clearAllMocks();
    sqliteService = SqliteService.getInstance();
    await GoogleAuthService.getInstance().signOut();

    // Drive is not reachable in unit tests: stub the folder service so sync passes succeed.
    const folderService = GoogleDriveFolderService.getInstance();
    vi.spyOn(folderService, 'ensureStorageFolder').mockResolvedValue('folder-test');
    vi.spyOn(folderService, 'uploadBookProgress').mockResolvedValue();
    vi.spyOn(folderService, 'fetchBookProgress').mockResolvedValue(null);
    vi.spyOn(folderService, 'fetchManifest').mockResolvedValue(null);
  });

  it('starts in unauthenticated visual state when user is not logged in', async () => {
    const syncStore = useSyncStore();
    await syncStore.init();

    expect(syncStore.syncVisualState).toBe('unauthenticated');
  });

  it('transitions from unauthenticated to syncing and then success/idle on login', async () => {
    const authStore = useAuthStore();
    const syncStore = useSyncStore();

    await syncStore.init();
    expect(syncStore.syncVisualState).toBe('unauthenticated');

    await authStore.login();

    expect(authStore.isAuthenticated).toBe(true);
    // After login, sync is triggered and transitions out of unauthenticated
    expect(syncStore.syncVisualState).not.toBe('unauthenticated');
    expect(['syncing', 'success', 'idle']).toContain(syncStore.syncVisualState);
  });

  it('resets visual state to unauthenticated when authStore logs out', async () => {
    const authStore = useAuthStore();
    const syncStore = useSyncStore();

    await authStore.login();
    expect(syncStore.syncVisualState).not.toBe('unauthenticated');

    await authStore.logout();
    expect(syncStore.syncVisualState).toBe('unauthenticated');
  });

  it('refreshes queue count and retains idle state when authenticated and online', async () => {
    vi.useFakeTimers();
    try {
      const authStore = useAuthStore();
      const syncStore = useSyncStore();

      await authStore.login();
      expect(syncStore.syncVisualState).toBe('success');

      vi.advanceTimersByTime(2500);
      expect(syncStore.syncVisualState).toBe('idle');

      await sqliteService.init();
      await syncStore.refreshQueueCount();
      expect(syncStore.pendingQueueCount).toBe(0);
      expect(syncStore.syncVisualState).toBe('idle');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the reason when the first sync after login fails, and recovers on retry', async () => {
    vi.spyOn(GoogleDriveFolderService.getInstance(), 'ensureStorageFolder')
      .mockRejectedValueOnce(new Error('Google Drive folder query failed: 403'))
      .mockResolvedValue('folder-test');
    const authStore = useAuthStore();
    const syncStore = useSyncStore();

    await authStore.login();
    expect(authStore.isAuthenticated).toBe(true);
    expect(syncStore.syncVisualState).toBe('error');
    expect(syncStore.errorMessage).toContain('403');

    await syncStore.triggerSync();
    expect(syncStore.syncVisualState).toBe('success');
    expect(syncStore.errorMessage).toBeNull();
  });

  it('drops the cached Drive folder on logout', async () => {
    const clearFolderCache = vi.spyOn(GoogleDriveFolderService.getInstance(), 'clearFolderCache');
    const authStore = useAuthStore();

    await authStore.login();
    await authStore.logout();

    expect(clearFolderCache).toHaveBeenCalled();
  });

  it('transitions to offline when offline is detected', async () => {
    const authStore = useAuthStore();
    const syncStore = useSyncStore();

    await authStore.login();
    syncStore.isOnline = false;

    await syncStore.refreshQueueCount();
    expect(syncStore.syncVisualState).toBe('offline');
  });
});

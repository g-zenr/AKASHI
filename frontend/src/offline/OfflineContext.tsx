import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { emitSyncChanged, runSync, subscribeSyncChanged } from './client';
import { getOfflineDb, hasIndexedDB } from './db';
import {
  clearAllOfflineData,
  clearWorkspaceData,
  ensureOwner,
  getStatusCounts,
  listConflicts,
  listQueue,
  resolveConflict,
  type ConflictChoice,
} from './engine';
import { isNoCacheMode, isWorkspaceOptedIn, setNoCacheMode, setWorkspaceOptIn } from './settings';
import type { ConflictRecord, QueuedMutation, SyncSummary } from './types';

interface OfflineCtx {
  online: boolean;
  syncing: boolean;
  pending: number;
  failed: number;
  conflicts: number;
  queue: QueuedMutation[];
  conflictList: ConflictRecord[];
  lastSyncAt: string | null;
  revokedNotice: string | null;
  noCacheMode: boolean;
  canInstall: boolean;
  installApp: () => Promise<void>;
  isOptedIn: (workspaceId: string) => boolean;
  setOptIn: (workspaceId: string, enabled: boolean) => Promise<void>;
  setNoCache: (enabled: boolean) => Promise<void>;
  syncNow: (workspaceId?: string) => Promise<SyncSummary | null>;
  refreshCounts: () => Promise<void>;
  resolve: (workspaceId: string, key: string, choice: ConflictChoice) => Promise<void>;
  clearWorkspace: (workspaceId: string) => Promise<void>;
  clearAll: () => Promise<void>;
  dismissRevokedNotice: () => void;
}

const noopAsync = async () => undefined;

const OfflineContext = createContext<OfflineCtx>({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  syncing: false,
  pending: 0,
  failed: 0,
  conflicts: 0,
  queue: [],
  conflictList: [],
  lastSyncAt: null,
  revokedNotice: null,
  noCacheMode: false,
  canInstall: false,
  installApp: noopAsync,
  isOptedIn: () => false,
  setOptIn: noopAsync,
  setNoCache: noopAsync,
  syncNow: async () => null,
  refreshCounts: noopAsync,
  resolve: noopAsync,
  clearWorkspace: noopAsync,
  clearAll: noopAsync,
  dismissRevokedNotice: () => undefined,
});

export const useOffline = () => useContext(OfflineContext);

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { workspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState(0);
  const [conflicts, setConflicts] = useState(0);
  const [queue, setQueue] = useState<QueuedMutation[]>([]);
  const [conflictList, setConflictList] = useState<ConflictRecord[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [revokedNotice, setRevokedNotice] = useState<string | null>(null);
  const [settingsTick, setSettingsTick] = useState(0);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const syncingRef = useRef(false);
  const userId = user?.id ?? null;

  const refreshCounts = useCallback(async () => {
    if (!hasIndexedDB()) {
      setPending(0); setFailed(0); setConflicts(0); setQueue([]); setConflictList([]);
      return;
    }
    try {
      const db = getOfflineDb();
      const counts = await getStatusCounts(db, workspaceId ?? undefined);
      setPending(counts.pending);
      setFailed(counts.failed);
      setConflicts(counts.conflicts);
      setQueue(await listQueue(db, workspaceId ?? undefined));
      setConflictList(await listConflicts(db, workspaceId ?? undefined));
    } catch {
      /* IndexedDB unavailable */
    }
  }, [workspaceId]);

  const syncNow = useCallback(
    async (wsOverride?: string): Promise<SyncSummary | null> => {
      const ws = wsOverride ?? workspaceId;
      if (!ws || !hasIndexedDB() || syncingRef.current) return null;
      syncingRef.current = true;
      setSyncing(true);
      try {
        const summary = await runSync(ws);
        if (!summary) return null;
        if (summary.pushed > 0 || summary.pulled > 0 || summary.conflicts > 0) {
          // Lists may have fetched before replay landed; refetch so replayed
          // and pulled changes are visible without a manual reload.
          void queryClient.invalidateQueries({ queryKey: ['items', ws] });
          void queryClient.invalidateQueries({ queryKey: ['dashboard', ws] });
        }
        if (summary.revoked) {
          await clearWorkspaceData(getOfflineDb(), ws).catch(() => undefined);
          setRevokedNotice(
            'The server refused this workspace (access revoked). Its local cached copies and queued changes on this device were cleared.',
          );
        }
        if (!summary.aborted) setLastSyncAt(new Date().toISOString());
        return summary;
      } catch {
        return null;
      } finally {
        syncingRef.current = false;
        setSyncing(false);
        // Link queries may have raced the replay and 404ed before the
        // created item existed; refetch them now that sync has settled.
        void queryClient.invalidateQueries({ queryKey: ['links', ws] });
        void refreshCounts();
        emitSyncChanged();
      }
    },
    [workspaceId, refreshCounts, queryClient],
  );

  useEffect(() => subscribeSyncChanged(() => void refreshCounts()), [refreshCounts]);

  useEffect(() => {
    if (!userId || !hasIndexedDB()) return;
    let cancelled = false;
    void ensureOwner(getOfflineDb(), userId)
      .then(async (cleared) => {
        if (cancelled) return;
        if (cleared) void queryClient.invalidateQueries({ queryKey: ['items'] });
        await refreshCounts();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId, queryClient, refreshCounts]);

  // Replay/pull on launch, focus, reconnect and manual refresh (handled by callers).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refreshing counts from the external IndexedDB store on mount/workspace change
    void refreshCounts();
    if (workspaceId && isWorkspaceOptedIn(workspaceId) && typeof navigator !== 'undefined' && navigator.onLine) {
      void syncNow(workspaceId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, userId]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      if (workspaceId && isWorkspaceOptedIn(workspaceId)) void syncNow(workspaceId);
    };
    const onOffline = () => setOnline(false);
    const onFocus = () => {
      setOnline(typeof navigator === 'undefined' ? true : navigator.onLine);
      if (workspaceId && isWorkspaceOptedIn(workspaceId)) void syncNow(workspaceId);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onFocus();
    };
    const onInstall = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('beforeinstallprompt', onInstall);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('beforeinstallprompt', onInstall);
    };
  }, [workspaceId, syncNow]);

  const setOptIn = useCallback(
    async (ws: string, enabled: boolean) => {
      await setWorkspaceOptIn(ws, enabled);
      setSettingsTick((t) => t + 1);
      if (enabled) await syncNow(ws);
      await refreshCounts();
    },
    [syncNow, refreshCounts],
  );

  const setNoCache = useCallback(
    async (enabled: boolean) => {
      await setNoCacheMode(enabled);
      setSettingsTick((t) => t + 1);
    },
    [],
  );

  const resolve = useCallback(
    async (ws: string, key: string, choice: ConflictChoice) => {
      if (!hasIndexedDB()) return;
      await resolveConflict(getOfflineDb(), ws, key, choice);
      await refreshCounts();
      await syncNow(ws);
    },
    [refreshCounts, syncNow],
  );

  const clearWorkspace = useCallback(
    async (ws: string) => {
      if (!hasIndexedDB()) return;
      await clearWorkspaceData(getOfflineDb(), ws);
      emitSyncChanged();
      await refreshCounts();
    },
    [refreshCounts],
  );

  const clearAll = useCallback(async () => {
    if (!hasIndexedDB()) return;
    await clearAllOfflineData(getOfflineDb());
    emitSyncChanged();
    await refreshCounts();
  }, [refreshCounts]);

  const installApp = useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    setInstallEvent(null);
  }, [installEvent]);

  const isOptedIn = useCallback(
    (ws: string) => {
      void settingsTick;
      return isWorkspaceOptedIn(ws);
    },
    [settingsTick],
  );

  const value = useMemo<OfflineCtx>(
    () => ({
      online,
      syncing,
      pending,
      failed,
      conflicts,
      queue,
      conflictList,
      lastSyncAt,
      revokedNotice,
      noCacheMode: isNoCacheMode(),
      canInstall: Boolean(installEvent),
      installApp,
      isOptedIn,
      setOptIn,
      setNoCache,
      syncNow,
      refreshCounts,
      resolve,
      clearWorkspace,
      clearAll,
      dismissRevokedNotice: () => setRevokedNotice(null),
    }),
    [
      online, syncing, pending, failed, conflicts, queue, conflictList, lastSyncAt,
      revokedNotice, installEvent, installApp, isOptedIn, setOptIn, setNoCache,
      syncNow, refreshCounts, resolve, clearWorkspace, clearAll,
    ],
  );

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

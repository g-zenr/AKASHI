import { GoTrueClient, type Session, type User } from '@supabase/auth-js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import { qk } from '../api/hooks';
import type { AppConfig } from '../api/types';
import { getOfflineDb, hasIndexedDB } from '../offline/db';
import { clearAllOfflineData } from '../offline/engine';
import { clearOfflineSettings } from '../offline/settings';

export function clearLocalCaches(queryClient: ReturnType<typeof useQueryClient>): void {
  queryClient.clear();
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('akashi-draft:') || k === 'akashi-workspace-id')) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* storage unavailable */
  }
}

const SESSION_MIRROR_KEY = 'akashi-offline-session';
const CONFIG_CACHE_KEY = 'akashi-config';

interface SessionMirror {
  userId: string;
  email: string | null;
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
}

export function readSessionMirror(): SessionMirror | null {
  try {
    const raw = localStorage.getItem(SESSION_MIRROR_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const r = parsed as Record<string, unknown>;
    if (typeof r.userId !== 'string' || !r.userId) return null;
    return {
      userId: r.userId,
      email: typeof r.email === 'string' ? r.email : null,
      accessToken: typeof r.accessToken === 'string' ? r.accessToken : '',
      refreshToken: typeof r.refreshToken === 'string' ? r.refreshToken : '',
      expiresAt: typeof r.expiresAt === 'number' ? r.expiresAt : null,
    };
  } catch {
    return null;
  }
}

function writeSessionMirror(s: Session): void {
  try {
    const mirror: SessionMirror = {
      userId: s.user.id,
      email: s.user.email ?? null,
      accessToken: s.access_token,
      refreshToken: s.refresh_token ?? '',
      expiresAt: s.expires_at ?? null,
    };
    localStorage.setItem(SESSION_MIRROR_KEY, JSON.stringify(mirror));
  } catch {
    /* storage unavailable */
  }
}

function mirrorSession(m: SessionMirror): Session {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: m.accessToken || 'offline-session',
    refresh_token: m.refreshToken || '',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: m.expiresAt && m.expiresAt > now ? m.expiresAt : now + 3600,
    user: {
      id: m.userId,
      email: m.email ?? undefined,
      aud: 'authenticated',
      role: 'authenticated',
      created_at: new Date(0).toISOString(),
      app_metadata: {},
      user_metadata: {},
    } as Session['user'],
  };
}

function readCachedConfig(): AppConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const r = parsed as Record<string, unknown>;
    if (typeof r.authUrl !== 'string' || typeof r.anonKey !== 'string') return null;
    return { authUrl: r.authUrl, anonKey: r.anonKey, appName: typeof r.appName === 'string' ? r.appName : 'Akashi' };
  } catch {
    return null;
  }
}

/** Wipe Dexie offline data, offline opt-in settings and the session mirror. */
export async function clearOfflineDataAndSettings(): Promise<void> {
  clearOfflineSettings();
  try {
    localStorage.removeItem(SESSION_MIRROR_KEY);
    localStorage.removeItem('akashi-workspaces-cache');
    localStorage.removeItem('akashi-me-cache');
  } catch {
    /* ignore */
  }
  if (hasIndexedDB()) {
    try {
      await clearAllOfflineData(getOfflineDb());
    } catch {
      /* Dexie unavailable */
    }
  }
}

/** GoTrue endpoint: accept a project URL, a proxy prefix, or a full …/auth/v1 URL. */
export function normalizeAuthUrl(raw: string): string {
  const u = raw.replace(/\/+$/, '');
  if (u.endsWith('/auth/v1')) return u;
  if (u.endsWith('/auth')) return `${u}/v1`;
  return `${u}/auth/v1`;
}

interface AuthCtx {
  loading: boolean;
  configError: Error | null;
  session: Session | null;
  user: User | null;
  appName: string;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOutUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthCtx>({
  loading: true,
  configError: null,
  session: null,
  user: null,
  appName: 'Akashi',
  signIn: async () => ({ error: 'Auth unavailable' }),
  signOutUser: async () => undefined,
});
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const configQuery = useQuery({ queryKey: qk.config, queryFn: () => api.getConfig(), retry: 1 });
  const [cachedConfig] = useState<AppConfig | null>(() => readCachedConfig());
  useEffect(() => {
    if (!configQuery.data) return;
    try {
      localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(configQuery.data));
    } catch {
      /* ignore */
    }
  }, [configQuery.data]);
  // When the auth/API server is unreachable, fall back to the last known config
  // so the stored session can still be read for offline work.
  const config = configQuery.data ?? (configQuery.isError ? cachedConfig : null);
  const [session, setSession] = useState<Session | null>(null);
  const [checked, setChecked] = useState(false);
  const hadSessionRef = useRef(false);
  const prevUserIdRef = useRef<string | null>(null);
  const clientKey = config ? `${config.authUrl}|${config.anonKey}` : '';

  const client = useMemo<GoTrueClient | null>(() => {
    if (!config || !config.authUrl || !config.anonKey) return null;
    const c = new GoTrueClient({
      url: normalizeAuthUrl(config.authUrl),
      headers: { apikey: config.anonKey },
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    });
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientKey]);

  useEffect(() => {
    api.setTokenGetter(async () => {
      if (!client) return readSessionMirror()?.accessToken || null;
      try {
        const { data } = await client.getSession();
        if (data.session?.access_token) return data.session.access_token;
      } catch {
        /* fall through to the stored mirror */
      }
      return readSessionMirror()?.accessToken || null;
    });
  }, [client]);

  useEffect(() => {
    if (!client) return;
    let mounted = true;
    let settled = false;
    const applySession = (s: Session | null) => {
      if (!mounted || settled) return;
      settled = true;
      let effective = s;
      if (s) writeSessionMirror(s);
      if (!effective) {
        // Auth server unreachable (config fetch failed or browser offline):
        // keep the last mirrored identity so cached reads and queued writes work.
        const mirror = readSessionMirror();
        const unreachable =
          configQuery.isError || (typeof navigator !== 'undefined' && !navigator.onLine);
        if (mirror && unreachable) effective = mirrorSession(mirror);
      }
      hadSessionRef.current = Boolean(effective);
      prevUserIdRef.current = effective?.user?.id ?? null;
      setSession(effective);
      setChecked(true);
    };
    const timer = window.setTimeout(() => applySession(null), 4000);
    void client
      .getSession()
      .then(({ data }) => {
        window.clearTimeout(timer);
        applySession(data.session);
      })
      .catch(() => {
        window.clearTimeout(timer);
        applySession(null);
      });
    const { data: sub } = client.onAuthStateChange((event, s) => {
      const newUserId = s?.user?.id ?? null;
      const switched = Boolean(prevUserIdRef.current && newUserId && prevUserIdRef.current !== newUserId);
      const revoked = event === 'SIGNED_OUT' && Boolean(prevUserIdRef.current);
      if (switched || revoked) {
        void clearOfflineDataAndSettings();
        queryClient.clear();
      } else if (hadSessionRef.current && !s && event === 'SIGNED_OUT') {
        queryClient.clear();
      }
      if (!s && event === 'INITIAL_SESSION' && hadSessionRef.current && readSessionMirror()) {
        // Keep the offline-mirrored session; getSession fallback already applied it.
        if (mounted) setChecked(true);
        return;
      }
      if (s) writeSessionMirror(s);
      prevUserIdRef.current = newUserId;
      hadSessionRef.current = Boolean(s);
      if (mounted) {
        setSession(s);
        setChecked(true);
      }
    });
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      sub.subscription.unsubscribe();
    };
    // configQuery.isError is read once for the offline fallback decision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, queryClient]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<{ error: string | null }> => {
      if (!client) return { error: 'Sign-in is not available yet. Try again in a moment.' };
      const { error } = await client.signInWithPassword({ email, password });
      return { error: error ? error.message : null };
    },
    [client],
  );

  const signOutUser = useCallback(async () => {
    clearLocalCaches(queryClient);
    await clearOfflineDataAndSettings();
    if (client) await client.signOut().catch(() => undefined);
    prevUserIdRef.current = null;
    setSession(null);
    queryClient.clear();
  }, [client, queryClient]);

  const configIncomplete = Boolean(config && (!config.authUrl || !config.anonKey));
  const value: AuthCtx = {
    loading:
      !configIncomplete &&
      (configQuery.isLoading ||
        (!!config && !checked) ||
        (!config && !configQuery.isError && configQuery.isFetching)),
    configError: configIncomplete
      ? new Error('Sign-in configuration is incomplete (missing authUrl or anonKey).')
      : configQuery.data || cachedConfig
        ? null
        : configQuery.error instanceof Error
          ? configQuery.error
          : null,
    session,
    user: session?.user ?? null,
    appName: config?.appName || 'Akashi',
    signIn,
    signOutUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

import { GoTrueClient, type Session, type User } from '@supabase/auth-js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import { qk } from '../api/hooks';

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
  const config = configQuery.data;
  const [session, setSession] = useState<Session | null>(null);
  const [checked, setChecked] = useState(false);
  const hadSessionRef = useRef(false);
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
      if (!client) return null;
      const { data } = await client.getSession();
      return data.session?.access_token ?? null;
    });
  }, [client]);

  useEffect(() => {
    if (!client) return;
    let mounted = true;
    void client.getSession().then(({ data }) => {
      if (!mounted) return;
      hadSessionRef.current = Boolean(data.session);
      setSession(data.session);
      setChecked(true);
    });
    const { data: sub } = client.onAuthStateChange((_event, s) => {
      if (hadSessionRef.current && !s) queryClient.clear();
      hadSessionRef.current = Boolean(s);
      setSession(s);
      setChecked(true);
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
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
    if (client) await client.signOut().catch(() => undefined);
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

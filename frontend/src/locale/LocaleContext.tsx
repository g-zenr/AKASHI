import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { api } from '../api/client';
import { qk } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { normalizeLocale, setCurrentLocale } from '../lib/locale';

const Ctx = createContext<string | undefined>(undefined);
export const useLocale = () => useContext(Ctx);

function cachedLocale(): string | undefined {
  try {
    const raw = localStorage.getItem('akashi-me-cache');
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { locale?: unknown };
    return typeof parsed.locale === 'string' ? parsed.locale : undefined;
  } catch {
    return undefined;
  }
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const meQuery = useQuery({
    queryKey: qk.me,
    queryFn: () => api.getMe(),
    enabled: Boolean(session),
    retry: false,
  });
  const locale = useMemo(
    () => normalizeLocale(meQuery.data?.locale ?? cachedLocale()),
    [meQuery.data?.locale],
  );

  useEffect(() => {
    setCurrentLocale(locale);
    if (locale) document.documentElement.lang = locale;
  }, [locale]);

  // Keep module-level formatters in sync before children render with the new
  // preference (the effect above covers the common path).
  if (locale !== undefined) setCurrentLocale(locale);

  return <Ctx.Provider value={locale}>{children}</Ctx.Provider>;
}

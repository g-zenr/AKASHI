let currentLocale: string | undefined;

export function normalizeLocale(value: string | null | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  try {
    return new Intl.DateTimeFormat(raw).resolvedOptions().locale || undefined;
  } catch {
    return undefined;
  }
}

export function setCurrentLocale(value: string | null | undefined): string | undefined {
  currentLocale = normalizeLocale(value);
  return currentLocale;
}

export function getCurrentLocale(): string | undefined {
  return currentLocale;
}

export function resolveLocale(value?: string | null): string | undefined {
  if (value != null) return normalizeLocale(value);
  return currentLocale;
}

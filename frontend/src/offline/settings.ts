import { hasIndexedDB, getOfflineDb, setMeta } from './db';

const NO_CACHE_KEY = 'akashi-offline:no-cache';
const optInKey = (workspaceId: string) => `akashi-offline:ws:${workspaceId}`;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

async function mirrorToDexie(key: string, value: string): Promise<void> {
  if (!hasIndexedDB()) return;
  try {
    await setMeta(getOfflineDb(), key, value);
  } catch {
    /* Dexie unavailable; localStorage remains the UI source */
  }
}

export function isNoCacheMode(): boolean {
  return read(NO_CACHE_KEY) === '1';
}

export async function setNoCacheMode(enabled: boolean): Promise<void> {
  write(NO_CACHE_KEY, enabled ? '1' : '0');
  await mirrorToDexie(NO_CACHE_KEY, enabled ? '1' : '0');
}

export function isWorkspaceOptedIn(workspaceId: string | null): boolean {
  if (!workspaceId || isNoCacheMode()) return false;
  return read(optInKey(workspaceId)) === '1';
}

export async function setWorkspaceOptIn(workspaceId: string, enabled: boolean): Promise<void> {
  write(optInKey(workspaceId), enabled ? '1' : '0');
  await mirrorToDexie(optInKey(workspaceId), enabled ? '1' : '0');
}

/** Offline writes are enabled only by explicit per-workspace opt-in, never in no-cache mode. */
export function isOfflineEnabled(workspaceId: string | null): boolean {
  return hasIndexedDB() && isWorkspaceOptedIn(workspaceId);
}

export function clearOfflineSettings(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('akashi-offline')) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}

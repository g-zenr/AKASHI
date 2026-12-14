import Dexie, { type Table } from 'dexie';
import type { CachedItemRecord, ConflictRecord, QueuedMutation } from './types';

export interface MetaRecord {
  key: string;
  value: string;
}

export function hasIndexedDB(): boolean {
  try {
    return typeof indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

export class AkashiOfflineDB extends Dexie {
  items!: Table<CachedItemRecord, string>;
  mutations!: Table<QueuedMutation, number>;
  conflicts!: Table<ConflictRecord, string>;
  meta!: Table<MetaRecord, string>;

  constructor(name = 'akashi-offline') {
    super(name);
    this.version(1).stores({
      items: 'key, workspaceId, type, id',
      mutations: '++seq, mutationId, workspaceId, status',
      conflicts: 'key, workspaceId, id',
      meta: 'key',
    });
  }
}

let shared: AkashiOfflineDB | null = null;

export function getOfflineDb(): AkashiOfflineDB {
  if (!shared) shared = new AkashiOfflineDB();
  return shared;
}

export const itemKey = (workspaceId: string, id: string) => `${workspaceId}:${id}`;
export const conflictKey = (workspaceId: string, id: string, mutationId: string) =>
  `${workspaceId}:${id}:${mutationId}`;
export const cursorMetaKey = (workspaceId: string) => `cursor:${workspaceId}`;

export async function getMeta(db: AkashiOfflineDB, key: string): Promise<string | null> {
  const row = await db.meta.get(key);
  return row?.value ?? null;
}

export async function setMeta(db: AkashiOfflineDB, key: string, value: string): Promise<void> {
  await db.meta.put({ key, value });
}

export async function getCursor(db: AkashiOfflineDB, workspaceId: string): Promise<number> {
  const raw = await getMeta(db, cursorMetaKey(workspaceId));
  const n = raw === null ? 0 : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

import { api, newMutationId } from '../api/client';
import type { Collection, Item, ItemInput } from '../api/types';
import { getOfflineDb, hasIndexedDB } from './db';
import {
  applyPatchToItem,
  buildCreateItem,
  enqueueMutation,
  syncNow,
} from './engine';
import { isOfflineEnabled } from './settings';
import { syncTransport } from './transport';
import type { MutationOp, SyncSummary } from './types';

export function makeUuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  c?.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const inFlight = new Map<string, Promise<SyncSummary>>();
const listeners = new Set<() => void>();

export function subscribeSyncChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emitSyncChanged(): void {
  listeners.forEach((fn) => fn());
}

/** Run one sync cycle per workspace at a time; concurrent callers share the run. */
export function runSync(workspaceId: string): Promise<SyncSummary | null> {
  if (!hasIndexedDB()) return Promise.resolve(null);
  const existing = inFlight.get(workspaceId);
  if (existing) return existing;
  const run = (async () => {
    try {
      return await syncNow(getOfflineDb(), syncTransport, workspaceId);
    } finally {
      inFlight.delete(workspaceId);
      emitSyncChanged();
    }
  })();
  inFlight.set(workspaceId, run);
  return run;
}

export interface SubmitArgs {
  workspaceId: string;
  collection: Collection;
  type: string;
  op: MutationOp;
  id?: string;
  baseVersion?: number;
  patch?: ItemInput;
  baseItem?: Item | null;
}

export interface SubmitResult {
  item: Item;
  queued: boolean;
}

async function directSubmit(args: SubmitArgs): Promise<Item> {
  const { workspaceId: ws, collection, op } = args;
  const patch = args.patch ?? {};
  switch (op) {
    case 'create':
      return api.createItem(ws, collection, patch);
    case 'update':
      return api.patchItem(ws, collection, args.id as string, { ...patch, version: args.baseVersion as number });
    case 'delete':
      return api.deleteItem(ws, collection, args.id as string, args.baseVersion as number);
    case 'restore':
      return api.restoreItem(ws, collection, args.id as string, args.baseVersion as number);
    case 'complete':
      return api.completeTask(ws, args.id as string, args.baseVersion as number);
    case 'reopen':
      return api.reopenTask(ws, args.id as string, args.baseVersion as number);
  }
}

/**
 * Create/edit a task or note. When the workspace is opted in for offline use the
 * mutation and optimistic item are committed to IndexedDB first and only then
 * acknowledged (queued=true); replay is triggered in the background.
 */
export async function submitItemMutation(args: SubmitArgs): Promise<SubmitResult> {
  if (!isOfflineEnabled(args.workspaceId)) {
    return { item: await directSubmit(args), queued: false };
  }
  const { workspaceId: ws, op, type } = args;
  const patch = args.patch ?? {};
  const baseItem = args.baseItem ?? null;
  const id = args.id ?? makeUuid();
  const now = new Date().toISOString();
  let optimistic: Item;
  if (op === 'create') {
    optimistic = buildCreateItem(id, type, patch);
  } else if (!baseItem) {
    throw new Error('Cannot queue this change without the current item.');
  } else if (op === 'update') {
    optimistic = applyPatchToItem(baseItem, patch);
  } else if (op === 'complete') {
    optimistic = { ...baseItem, status: 'done', completedAt: now, version: baseItem.version + 1, updatedAt: now };
  } else if (op === 'reopen') {
    optimistic = { ...baseItem, status: 'todo', completedAt: null, version: baseItem.version + 1, updatedAt: now };
  } else if (op === 'delete') {
    optimistic = { ...baseItem, deletedAt: now, version: baseItem.version + 1, updatedAt: now };
  } else {
    optimistic = { ...baseItem, deletedAt: null, version: baseItem.version + 1, updatedAt: now };
  }
  const mutation = {
    mutationId: newMutationId(),
    op,
    type,
    id,
    baseVersion: op === 'create' ? 0 : (args.baseVersion ?? baseItem?.version),
    patch: op === 'create' || op === 'update' ? patch : undefined,
  };
  await enqueueMutation(getOfflineDb(), { workspaceId: ws, mutation, baseItem, localItem: optimistic });
  emitSyncChanged();
  if (typeof navigator === 'undefined' || navigator.onLine) {
    void runSync(ws).catch(() => undefined);
  }
  return { item: optimistic, queued: true };
}

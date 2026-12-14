import type { Item, ItemInput } from '../api/types';
import { newMutationId } from '../api/client';
import {
  conflictKey,
  cursorMetaKey,
  getCursor,
  itemKey,
  setMeta,
  type AkashiOfflineDB,
} from './db';
import type {
  ConflictRecord,
  Mutation,
  QueuedMutation,
  SyncSummary,
  SyncTransport,
} from './types';

const CACHE_TYPES = new Set(['task', 'note']);
const PAGE_LIMIT = 100;

function clone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

function statusOf(e: unknown): number | null {
  if (typeof e === 'object' && e !== null && 'status' in e) {
    const s = (e as { status?: unknown }).status;
    return typeof s === 'number' ? s : null;
  }
  return null;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'Sync failed.';
}

const eq = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Apply a contract patch to a cached item (local optimistic view). */
export function applyPatchToItem(item: Item, patch: ItemInput, versionBump = true): Item {
  const out: Item = { ...clone(item), data: { ...(item.data ?? {}) } };
  if (patch.title !== undefined) out.title = patch.title;
  if (patch.body !== undefined) out.body = patch.body;
  if (patch.status !== undefined) {
    out.status = patch.status;
    // Mirror the server: entering a done status stamps completion,
    // leaving it clears the stamp (board moves PATCH status directly).
    const doneNow = patch.status !== null && ['done', 'completed', 'complete', 'closed', 'achieved'].includes(patch.status.toLowerCase());
    if (doneNow && !out.completedAt) out.completedAt = new Date().toISOString();
    if (patch.status && !doneNow) out.completedAt = null;
  }
  if (patch.priority !== undefined) out.priority = patch.priority;
  if (patch.projectId !== undefined) out.projectId = patch.projectId;
  if (patch.parentId !== undefined) out.parentId = patch.parentId;
  if (patch.startAt !== undefined) out.startAt = patch.startAt;
  if (patch.endAt !== undefined) out.endAt = patch.endAt;
  if (patch.startDate !== undefined) out.startDate = patch.startDate;
  if (patch.dueDate !== undefined) out.dueDate = patch.dueDate;
  if (patch.amountMinor !== undefined) out.amountMinor = patch.amountMinor;
  if (patch.currency !== undefined) out.currency = patch.currency;
  if (patch.pinned !== undefined) out.pinned = patch.pinned;
  if (patch.archivedAt !== undefined) out.archivedAt = patch.archivedAt;
  if (patch.tags !== undefined) out.tags = [...patch.tags];
  if (patch.data !== undefined) {
    for (const [k, v] of Object.entries(patch.data)) {
      if (v === null) delete out.data[k];
      else out.data[k] = clone(v);
    }
  }
  if (versionBump) out.version = item.version + 1;
  out.updatedAt = new Date().toISOString();
  return out;
}

export function buildCreateItem(id: string, type: string, patch: ItemInput): Item {
  const now = new Date().toISOString();
  const fallbackStatus = type === 'task' ? 'todo' : type === 'note' ? 'active' : null;
  return {
    id,
    type,
    title: patch.title ?? '',
    body: patch.body ?? '',
    data: clone(patch.data ?? {}),
    status: patch.status !== undefined ? patch.status : fallbackStatus,
    priority: patch.priority ?? null,
    projectId: patch.projectId ?? null,
    parentId: patch.parentId ?? null,
    startAt: patch.startAt ?? null,
    endAt: patch.endAt ?? null,
    startDate: patch.startDate ?? null,
    dueDate: patch.dueDate ?? null,
    amountMinor: patch.amountMinor ?? null,
    currency: patch.currency ?? null,
    position: patch.position ?? null,
    pinned: patch.pinned ?? false,
    tags: patch.tags ? [...patch.tags] : [],
    completedAt: null,
    archivedAt: patch.archivedAt ?? null,
    deletedAt: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

/** Field diff base -> target as a contract patch (data null deletes a key). */
export function diffPatch(base: Item | null, target: Item): ItemInput {
  const b = base as Item | null;
  const out: ItemInput = {};
  const str = (k: 'title' | 'body' | 'status' | 'projectId' | 'parentId' | 'startAt' | 'endAt' | 'startDate' | 'dueDate' | 'currency' | 'archivedAt') => {
    if (!eq(target[k], b?.[k])) (out as Record<string, unknown>)[k] = target[k];
  };
  (['title', 'body', 'status', 'projectId', 'parentId', 'startAt', 'endAt', 'startDate', 'dueDate', 'currency', 'archivedAt'] as const).forEach(str);
  if (!eq(target.priority, b?.priority)) out.priority = target.priority;
  if (!eq(target.amountMinor, b?.amountMinor)) out.amountMinor = target.amountMinor;
  if (!eq(target.position, b?.position)) out.position = target.position;
  if (!eq(target.pinned, b?.pinned)) out.pinned = target.pinned;
  if (!eq(target.tags, b?.tags)) out.tags = [...target.tags];
  const data: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(b?.data ?? {}), ...Object.keys(target.data ?? {})]);
  for (const k of keys) {
    if (!eq(target.data[k], b?.data?.[k])) data[k] = k in target.data ? clone(target.data[k]) : null;
  }
  if (Object.keys(data).length) out.data = data;
  return out;
}

/** Merge local edits (vs base) onto the server version, preserving both note bodies. */
export function mergeItems(base: Item | null, server: Item, local: Item): Item {
  const out: Item = { ...clone(server), data: clone(server.data ?? {}) };
  const fields = [
    'title', 'body', 'status', 'priority', 'projectId', 'parentId', 'startAt', 'endAt',
    'startDate', 'dueDate', 'amountMinor', 'currency', 'position', 'pinned', 'archivedAt',
  ] as const;
  for (const k of fields) {
    const localChanged = !eq(local[k], base?.[k]);
    const serverChanged = !eq(server[k], base?.[k]);
    if (!localChanged) continue;
    if (serverChanged && !eq(local[k], server[k]) && k === 'body') {
      out.body = server.body ? `${local.body}\n\n--- Server version ---\n${server.body}` : local.body;
    } else {
      (out as unknown as Record<string, unknown>)[k] = clone(local[k]);
    }
  }
  if (!eq(local.tags, base?.tags)) {
    out.tags = eq(server.tags, base?.tags) || eq(local.tags, server.tags)
      ? [...local.tags]
      : Array.from(new Set([...(server.tags ?? []), ...(local.tags ?? [])]));
  }
  const dataKeys = new Set([
    ...Object.keys(base?.data ?? {}),
    ...Object.keys(server.data ?? {}),
    ...Object.keys(local.data ?? {}),
  ]);
  for (const k of dataKeys) {
    const localChanged = !eq(local.data[k], base?.data?.[k]);
    if (!localChanged) continue;
    if (k in local.data) out.data[k] = clone(local.data[k]);
    else delete out.data[k];
  }
  return out;
}

export async function cacheItems(db: AkashiOfflineDB, workspaceId: string, items: Item[]): Promise<void> {
  // Never overwrite a still-queued optimistic item with the server copy.
  const queued = await db.mutations.where('workspaceId').equals(workspaceId).toArray();
  const pendingIds = new Set(
    queued.filter((q) => q.status === 'pending').map((q) => q.mutation.id).filter(Boolean) as string[],
  );
  const rows = items
    .filter((i) => i.id && CACHE_TYPES.has(i.type) && !i.deletedAt && !pendingIds.has(i.id))
    .map((item) => ({ key: itemKey(workspaceId, item.id), workspaceId, id: item.id, type: item.type, item: clone(item) }));
  if (rows.length) await db.items.bulkPut(rows);
}

export interface CachedFilter {
  type?: string;
  q?: string;
  status?: string;
  projectId?: string;
  parentId?: string;
  tag?: string;
  pinned?: boolean;
}

export async function getCachedItems(
  db: AkashiOfflineDB,
  workspaceId: string,
  filter: CachedFilter = {},
): Promise<Item[]> {
  const rows = await db.items.where('workspaceId').equals(workspaceId).toArray();
  let items = rows.map((r) => r.item).filter((i) => !i.deletedAt);
  if (filter.type) items = items.filter((i) => i.type === filter.type);
  if (filter.q) {
    const needle = filter.q.toLowerCase();
    items = items.filter((i) => `${i.title} ${i.body}`.toLowerCase().includes(needle));
  }
  if (filter.status) items = items.filter((i) => i.status === filter.status);
  if (filter.projectId) items = items.filter((i) => i.projectId === filter.projectId);
  if (filter.parentId) items = items.filter((i) => i.parentId === filter.parentId);
  if (filter.tag) {
    const tag = filter.tag;
    items = items.filter((i) => i.tags.includes(tag));
  }
  if (filter.pinned) items = items.filter((i) => i.pinned);
  items.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
  return items;
}

export async function listQueue(db: AkashiOfflineDB, workspaceId?: string): Promise<QueuedMutation[]> {
  const all = await db.mutations.orderBy('seq').toArray();
  return workspaceId ? all.filter((q) => q.workspaceId === workspaceId) : all;
}

export async function listConflicts(db: AkashiOfflineDB, workspaceId?: string): Promise<ConflictRecord[]> {
  const all = workspaceId
    ? await db.conflicts.where('workspaceId').equals(workspaceId).toArray()
    : await db.conflicts.toArray();
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getStatusCounts(
  db: AkashiOfflineDB,
  workspaceId?: string,
): Promise<{ pending: number; failed: number; conflicts: number }> {
  const [queue, conflicts] = await Promise.all([listQueue(db, workspaceId), listConflicts(db, workspaceId)]);
  return {
    pending: queue.filter((q) => q.status === 'pending').length,
    failed: queue.filter((q) => q.status === 'failed').length,
    conflicts: conflicts.length,
  };
}

interface EnqueueInput {
  workspaceId: string;
  mutation: Mutation;
  baseItem: Item | null;
  localItem: Item | null;
}

/**
 * Durably queue a mutation and put its optimistic item in the cache in one
 * transaction. The returned promise resolves only after the IndexedDB commit,
 * so callers must not acknowledge a capture before awaiting it.
 */
export async function enqueueMutation(db: AkashiOfflineDB, input: EnqueueInput): Promise<QueuedMutation> {
  const { workspaceId, mutation } = input;
  const record: QueuedMutation = {
    mutationId: mutation.mutationId,
    workspaceId,
    mutation: clone(mutation),
    baseItem: input.baseItem ? clone(input.baseItem) : null,
    localItem: input.localItem ? clone(input.localItem) : null,
    queuedAt: new Date().toISOString(),
    attempts: 0,
    status: 'pending',
    lastError: null,
  };
  await db.transaction('rw', db.items, db.mutations, async () => {
    record.seq = await db.mutations.add(record);
    const id = mutation.id;
    if (!id) return;
    if (mutation.op === 'delete') {
      await db.items.delete(itemKey(workspaceId, id));
    } else if (input.localItem && CACHE_TYPES.has(input.localItem.type)) {
      await db.items.put({
        key: itemKey(workspaceId, id),
        workspaceId,
        id,
        type: input.localItem.type,
        item: clone(input.localItem),
      });
    }
  });
  return record;
}

export async function replayQueue(
  db: AkashiOfflineDB,
  transport: SyncTransport,
  workspaceId: string,
): Promise<Pick<SyncSummary, 'pushed' | 'replayed' | 'conflicts' | 'failed' | 'pending' | 'revoked' | 'aborted'>> {
  const summary = {
    pushed: 0, replayed: 0, conflicts: 0, failed: 0, pending: 0,
    revoked: false, aborted: false,
  };
  const blocked = new Set<string>();
  // One mutation at a time keeps the durable queue strictly ordered and lets a
  // conflict/failure block only later edits of the same item.
  for (;;) {
    const queue = (await listQueue(db, workspaceId)).filter((q) => q.status === 'pending');
    const next = queue.find((q) => {
      const id = q.mutation.id ?? '';
      return !blocked.has(id);
    });
    if (!next || next.seq === undefined) break;
    const itemId = next.mutation.id ?? '';
    let results: Awaited<ReturnType<SyncTransport['pushMutations']>>['results'];
    try {
      const res = await transport.pushMutations(workspaceId, [clone(next.mutation)]);
      results = res.results;
    } catch (e) {
      await db.mutations.update(next.seq, {
        attempts: next.attempts + 1,
        lastError: errorText(e),
      });
      if (statusOf(e) === 403) summary.revoked = true;
      summary.aborted = true;
      break;
    }
    const result = results[0];
    if (!result) {
      await db.mutations.update(next.seq, { attempts: next.attempts + 1, lastError: 'Empty sync response.' });
      summary.aborted = true;
      break;
    }
    if (result.status === 'applied' || result.status === 'replayed') {
      summary.pushed += 1;
      if (result.status === 'replayed') summary.replayed += 1;
      await db.transaction('rw', db.items, db.mutations, async () => {
        await db.mutations.delete(next.seq as number);
        if (result.item && result.item.id) {
          const applied = clone(result.item);
          if (applied.deletedAt || applied.version === 0) {
            await db.items.delete(itemKey(workspaceId, applied.id));
          } else if (CACHE_TYPES.has(applied.type)) {
            await db.items.put({
              key: itemKey(workspaceId, applied.id), workspaceId, id: applied.id, type: applied.type, item: applied,
            });
          }
          // Later queued edits of this item must build on the server version.
          const later = (await db.mutations.where('workspaceId').equals(workspaceId).toArray())
            .filter((q) => q.seq !== undefined && q.seq > (next.seq as number) && q.mutation.id === applied.id);
          for (const q of later) {
            if (q.mutation.baseVersion !== undefined) {
              await db.mutations.update(q.seq as number, {
                mutation: { ...q.mutation, baseVersion: applied.version },
              });
            }
          }
        } else if (itemId) {
          await db.items.delete(itemKey(workspaceId, itemId));
        }
      });
      continue;
    }
    const code = result.error?.code ?? 'error';
    const message = result.error?.message ?? 'Sync rejected this change.';
    if ((code === 'version_conflict' || code === 'id_conflict') && result.item && itemId) {
      summary.conflicts += 1;
      blocked.add(itemId);
      const conflict: ConflictRecord = {
        key: conflictKey(workspaceId, itemId, next.mutationId),
        workspaceId,
        id: itemId,
        mutationId: next.mutationId,
        op: next.mutation.op,
        type: next.mutation.type,
        baseItem: next.baseItem ? clone(next.baseItem) : null,
        localItem: next.localItem ? clone(next.localItem) : null,
        serverItem: clone(result.item),
        patch: next.mutation.patch ? clone(next.mutation.patch) : undefined,
        createdAt: new Date().toISOString(),
      };
      await db.transaction('rw', db.items, db.mutations, db.conflicts, async () => {
        await db.mutations.delete(next.seq as number);
        await db.conflicts.put(conflict);
        // Keep the local optimistic item cached; both versions live in the conflict.
        if (next.localItem && next.mutation.op !== 'delete' && CACHE_TYPES.has(next.localItem.type)) {
          await db.items.put({
            key: itemKey(workspaceId, itemId), workspaceId, id: itemId, type: next.localItem.type, item: clone(next.localItem),
          });
        }
      });
      continue;
    }
    summary.failed += 1;
    if (itemId) blocked.add(itemId);
    await db.mutations.update(next.seq, {
      status: 'failed',
      attempts: next.attempts + 1,
      lastError: `${code}: ${message}`,
    });
  }
  const counts = await getStatusCounts(db, workspaceId);
  summary.pending = counts.pending;
  return summary;
}

export async function pullChanges(
  db: AkashiOfflineDB,
  transport: SyncTransport,
  workspaceId: string,
  opts: { limit?: number; types?: string[] } = {},
): Promise<{ pulled: number; cursor: number; revoked: boolean; aborted: boolean }> {
  const limit = Math.min(100, Math.max(1, opts.limit ?? PAGE_LIMIT));
  const types = new Set(opts.types ?? ['task', 'note']);
  let cursor = await getCursor(db, workspaceId);
  let pulled = 0;
  for (let page = 0; page < 10000; page += 1) {
    let res: Awaited<ReturnType<SyncTransport['pullChanges']>>;
    try {
      res = await transport.pullChanges(workspaceId, cursor, limit);
    } catch (e) {
      return { pulled, cursor, revoked: statusOf(e) === 403, aborted: true };
    }
    const before = cursor;
    await db.transaction('rw', db.items, db.mutations, db.conflicts, db.meta, async () => {
      const queued = await db.mutations.where('workspaceId').equals(workspaceId).toArray();
      const pendingIds = new Set(queued.map((q) => q.mutation.id).filter(Boolean) as string[]);
      const conflictRows = await db.conflicts.where('workspaceId').equals(workspaceId).toArray();
      const conflictIds = new Set(conflictRows.map((c) => c.id));
      for (const change of res.changes) {
        const item = change.item;
        if (!item?.id) continue;
        const tombstone = item.version === 0 || Boolean(item.deletedAt);
        if (!types.has(item.type) && !tombstone) continue;
        const guarded = pendingIds.has(item.id) || conflictIds.has(item.id);
        if (tombstone) {
          if (!guarded) await db.items.delete(itemKey(workspaceId, item.id));
        } else if (!guarded && types.has(item.type)) {
          await db.items.put({
            key: itemKey(workspaceId, item.id), workspaceId, id: item.id, type: item.type, item: clone(item),
          });
        }
      }
      cursor = res.nextSince;
      await setMeta(db, cursorMetaKey(workspaceId), String(cursor));
    });
    pulled += res.changes.length;
    if (res.changes.length === 0 || res.nextSince === before || res.changes.length < limit) break;
    cursor = res.nextSince;
  }
  return { pulled, cursor, revoked: false, aborted: false };
}

export async function syncNow(
  db: AkashiOfflineDB,
  transport: SyncTransport,
  workspaceId: string,
): Promise<SyncSummary> {
  const replay = await replayQueue(db, transport, workspaceId);
  let pulled = 0;
  let cursor = await getCursor(db, workspaceId);
  let revoked = replay.revoked;
  if (!replay.aborted) {
    const pull = await pullChanges(db, transport, workspaceId);
    pulled = pull.pulled;
    cursor = pull.cursor;
    revoked = revoked || pull.revoked;
  }
  return {
    pushed: replay.pushed,
    replayed: replay.replayed,
    conflicts: replay.conflicts,
    failed: replay.failed,
    pending: replay.pending,
    pulled,
    cursor,
    revoked,
    aborted: replay.aborted,
  };
}

export type ConflictChoice = 'mine' | 'server' | 'merge';

export async function resolveConflict(
  db: AkashiOfflineDB,
  workspaceId: string,
  key: string,
  choice: ConflictChoice,
): Promise<{ enqueued: boolean; mutationId: string | null }> {
  const record = await db.conflicts.get(key);
  if (!record || record.workspaceId !== workspaceId) throw new Error('Conflict not found.');
  if (choice === 'server') {
    await db.transaction('rw', db.items, db.conflicts, async () => {
      if (record.serverItem.deletedAt || record.serverItem.version === 0) {
        await db.items.delete(itemKey(workspaceId, record.id));
      } else if (CACHE_TYPES.has(record.serverItem.type)) {
        await db.items.put({
          key: itemKey(workspaceId, record.id), workspaceId, id: record.id,
          type: record.serverItem.type, item: clone(record.serverItem),
        });
      }
      await db.conflicts.delete(key);
    });
    return { enqueued: false, mutationId: null };
  }
  const local = record.localItem;
  if (!local && record.op !== 'delete') throw new Error('Local version is missing.');
  const target: Item | null = choice === 'merge' && local
    ? mergeItems(record.baseItem, record.serverItem, local)
    : local;
  let mutation: Mutation;
  let optimistic: Item | null;
  const baseVersion = record.serverItem.version;
  if (record.op === 'delete') {
    mutation = { mutationId: newMutationId(), op: 'delete', type: record.type, id: record.id, baseVersion };
    optimistic = null;
  } else if (record.op === 'complete' || record.op === 'reopen' || record.op === 'restore') {
    mutation = { mutationId: newMutationId(), op: record.op, type: record.type, id: record.id, baseVersion };
    optimistic = target ? { ...clone(target), version: baseVersion + 1 } : null;
  } else if (record.op === 'create') {
    mutation = {
      mutationId: newMutationId(), op: 'update', type: record.type, id: record.id, baseVersion,
      patch: diffPatch(record.serverItem, target as Item),
    };
    optimistic = target ? { ...clone(target), version: baseVersion + 1 } : null;
  } else {
    const patch = choice === 'merge'
      ? diffPatch(record.serverItem, target as Item)
      : diffPatch(record.baseItem, target as Item);
    mutation = {
      mutationId: newMutationId(), op: 'update', type: record.type, id: record.id, baseVersion,
      patch: Object.keys(patch).length ? patch : (record.patch ? clone(record.patch) : patch),
    };
    optimistic = target ? { ...clone(target), version: baseVersion + 1 } : null;
  }
  await db.transaction('rw', db.items, db.mutations, db.conflicts, async () => {
    await db.mutations.add({
      mutationId: mutation.mutationId,
      workspaceId,
      mutation: clone(mutation),
      baseItem: clone(record.serverItem),
      localItem: optimistic ? clone(optimistic) : (local ? clone(local) : null),
      queuedAt: new Date().toISOString(),
      attempts: 0,
      status: 'pending',
      lastError: null,
    } satisfies QueuedMutation);
    if (mutation.op === 'delete') {
      await db.items.delete(itemKey(workspaceId, record.id));
    } else if (optimistic && CACHE_TYPES.has(optimistic.type)) {
      await db.items.put({
        key: itemKey(workspaceId, record.id), workspaceId, id: record.id, type: optimistic.type, item: clone(optimistic),
      });
    }
    await db.conflicts.delete(key);
  });
  return { enqueued: true, mutationId: mutation.mutationId };
}

export async function clearWorkspaceData(db: AkashiOfflineDB, workspaceId: string): Promise<void> {
  await db.transaction('rw', db.items, db.mutations, db.conflicts, db.meta, async () => {
    await db.items.where('workspaceId').equals(workspaceId).delete();
    await db.mutations.where('workspaceId').equals(workspaceId).delete();
    await db.conflicts.where('workspaceId').equals(workspaceId).delete();
    await db.meta.delete(cursorMetaKey(workspaceId));
  });
}

export async function clearAllOfflineData(db: AkashiOfflineDB): Promise<void> {
  const owner = await db.meta.get('ownerId');
  await db.transaction('rw', db.items, db.mutations, db.conflicts, db.meta, async () => {
    await db.items.clear();
    await db.mutations.clear();
    await db.conflicts.clear();
    await db.meta.clear();
    // Keep the account marker so ensureOwner still detects a later switch.
    if (owner) await db.meta.put(owner);
  });
}

/** Scope the cache to one account; switching accounts wipes the previous account's data. */
export async function ensureOwner(db: AkashiOfflineDB, ownerId: string): Promise<boolean> {
  const current = await db.meta.get('ownerId');
  if (!current) {
    await setMeta(db, 'ownerId', ownerId);
    return false;
  }
  if (current.value === ownerId) return false;
  await clearAllOfflineData(db);
  await setMeta(db, 'ownerId', ownerId);
  return true;
}

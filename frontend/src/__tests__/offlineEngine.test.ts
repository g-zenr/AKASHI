import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, type Item } from '../api/types';
import { AkashiOfflineDB, getCursor } from '../offline/db';
import {
  applyPatchToItem,
  buildCreateItem,
  cacheItems,
  clearAllOfflineData,
  enqueueMutation,
  ensureOwner,
  getCachedItems,
  getStatusCounts,
  listConflicts,
  listQueue,
  pullChanges,
  resolveConflict,
  syncNow,
} from '../offline/engine';
import { clearOfflineSettings } from '../offline/settings';
import type { Mutation, SyncResult, SyncTransport } from '../offline/types';

const WS = '11111111-1111-4111-8111-111111111111';
let dbCounter = 0;
let db: AkashiOfflineDB;
const openDbs: AkashiOfflineDB[] = [];

function freshDb(): AkashiOfflineDB {
  const next = new AkashiOfflineDB(`akashi-test-${(dbCounter += 1)}`);
  openDbs.push(next);
  return next;
}

function seedItem(partial: Partial<Item> & { id: string; type: string; title: string }): Item {
  return {
    body: '',
    data: {},
    status: partial.type === 'task' ? 'todo' : 'active',
    priority: null,
    projectId: null,
    parentId: null,
    startAt: null,
    endAt: null,
    startDate: null,
    dueDate: null,
    amountMinor: null,
    currency: null,
    position: null,
    pinned: false,
    tags: [],
    completedAt: null,
    archivedAt: null,
    deletedAt: null,
    version: 1,
    createdAt: '2026-12-14T09:00:00.000Z',
    updatedAt: '2026-12-14T09:00:00.000Z',
    ...partial,
  };
}

class FakeServer implements SyncTransport {
  store = new Map<string, Item>();
  seqById = new Map<string, number>();
  tombstones: { seq: number; item: Item }[] = [];
  receipts = new Map<string, Item>();
  calls: string[] = [];
  seq = 0;
  loseNextResponse = false;

  seed(item: Item): void {
    this.seq += 1;
    this.store.set(item.id, structuredClone(item));
    this.seqById.set(item.id, this.seq);
  }

  private touch(item: Item): Item {
    this.seq += 1;
    const saved = structuredClone(item);
    this.store.set(saved.id, saved);
    this.seqById.set(saved.id, this.seq);
    return structuredClone(saved);
  }

  async pushMutations(_ws: string, mutations: Mutation[]): Promise<{ results: SyncResult[] }> {
    const results: SyncResult[] = [];
    for (const m of mutations) {
      this.calls.push(m.mutationId);
      const replay = this.receipts.get(m.mutationId);
      if (replay) {
        results.push({ mutationId: m.mutationId, status: 'replayed', item: structuredClone(replay) });
        continue;
      }
      const title = m.patch?.title;
      if (title === 'Bad item' || title === 'Bad item 2') {
        results.push({
          mutationId: m.mutationId, status: 'error',
          error: { code: 'validation_failed', message: 'Title rejected.', fields: { title: 'rejected' } },
        });
        continue;
      }
      if (m.op === 'create') {
        const id = m.id as string;
        const existing = this.store.get(id);
        if (existing) {
          results.push({
            mutationId: m.mutationId, status: 'error', item: structuredClone(existing),
            error: { code: 'id_conflict', message: 'An item with this id already exists.' },
          });
          continue;
        }
        const created = this.touch(buildCreateItem(id, m.type, m.patch ?? {}));
        this.receipts.set(m.mutationId, structuredClone(created));
        if (this.loseNextResponse) {
          this.loseNextResponse = false;
          throw new ApiError({ status: 0, code: 'network', message: 'Response lost.' });
        }
        results.push({ mutationId: m.mutationId, status: 'applied', item: created });
        continue;
      }
      const id = m.id as string;
      const current = this.store.get(id);
      if (!current) {
        results.push({
          mutationId: m.mutationId, status: 'error',
          error: { code: 'not_found', message: 'Item not found.' },
        });
        continue;
      }
      if (m.baseVersion !== undefined && m.baseVersion !== current.version) {
        results.push({
          mutationId: m.mutationId, status: 'error', item: structuredClone(current),
          error: { code: 'version_conflict', message: 'Item was modified; reload and retry.' },
        });
        continue;
      }
      let next: Item;
      if (m.op === 'delete') {
        next = { ...current, deletedAt: '2026-12-14T10:00:00.000Z', version: current.version + 1 };
      } else if (m.op === 'complete') {
        next = { ...current, status: 'done', completedAt: '2026-12-14T10:00:00.000Z', version: current.version + 1 };
      } else if (m.op === 'reopen') {
        next = { ...current, status: 'todo', completedAt: null, version: current.version + 1 };
      } else {
        next = applyPatchToItem(current, m.patch ?? {});
      }
      const saved = this.touch(next);
      this.receipts.set(m.mutationId, structuredClone(saved));
      results.push({ mutationId: m.mutationId, status: 'applied', item: saved });
    }
    return { results };
  }

  async pullChanges(
    _ws: string,
    since: number,
    limit = 100,
  ): Promise<{ changes: { changeSeq: number; item: Item }[]; nextSince: number }> {
    const all = [
      ...[...this.store.entries()].map(([id, item]) => ({ changeSeq: this.seqById.get(id) ?? 0, item: structuredClone(item) })),
      ...this.tombstones.map((t) => ({ changeSeq: t.seq, item: structuredClone(t.item) })),
    ]
      .filter((c) => c.changeSeq > since)
      .sort((a, b) => a.changeSeq - b.changeSeq);
    const page = all.slice(0, limit);
    return { changes: page, nextSince: page.length ? page[page.length - 1].changeSeq : since };
  }
}

const mutation = (partial: Partial<Mutation> & { op: Mutation['op']; type: string }): Mutation => ({
  mutationId: `mut-${Math.random().toString(36).slice(2)}`,
  ...partial,
});

beforeEach(() => {
  db = freshDb();
});

afterEach(async () => {
  await Promise.all(openDbs.splice(0).map(async (d) => {
    try {
      await clearAllOfflineData(d);
      d.close();
      await d.delete();
    } catch {
      /* already gone */
    }
  }));
});

describe('offline engine', () => {
  it('replays the durable queue in order and survives a reload before sync', async () => {
    const server = new FakeServer();
    const idA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const idB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const itemA = buildCreateItem(idA, 'task', { title: 'First', status: 'todo' });
    const itemB = buildCreateItem(idB, 'task', { title: 'Second', status: 'todo' });
    const editedA = applyPatchToItem(itemA, { title: 'First edited' });
    const m1 = mutation({ op: 'create', type: 'task', id: idA, baseVersion: 0, patch: { title: 'First', status: 'todo' } });
    const m2 = mutation({ op: 'create', type: 'task', id: idB, baseVersion: 0, patch: { title: 'Second', status: 'todo' } });
    const m3 = mutation({ op: 'update', type: 'task', id: idA, baseVersion: 1, patch: { title: 'First edited' } });

    await enqueueMutation(db, { workspaceId: WS, mutation: m1, baseItem: null, localItem: itemA });
    await enqueueMutation(db, { workspaceId: WS, mutation: m2, baseItem: null, localItem: itemB });
    await enqueueMutation(db, { workspaceId: WS, mutation: m3, baseItem: itemA, localItem: editedA });

    // Simulated reload: a fresh Dexie instance over the same database sees the queue.
    const reopened = new AkashiOfflineDB(db.name);
    openDbs.push(reopened);
    expect((await listQueue(reopened, WS)).map((q) => q.mutationId)).toEqual([m1.mutationId, m2.mutationId, m3.mutationId]);
    expect((await getCachedItems(reopened, WS)).map((i) => i.title).sort()).toEqual(['First edited', 'Second']);

    const summary = await syncNow(reopened, server, WS);
    expect(server.calls).toEqual([m1.mutationId, m2.mutationId, m3.mutationId]);
    expect(summary.pushed).toBe(3);
    expect(summary.pending).toBe(0);
    expect(server.store.get(idA)?.title).toBe('First edited');
    expect(server.store.get(idA)?.version).toBe(2);
    expect(await listQueue(reopened, WS)).toEqual([]);
    expect((await getCachedItems(reopened, WS)).find((i) => i.id === idA)?.version).toBe(2);
  });

  it('replays idempotently after a lost response without duplicating effects', async () => {
    const server = new FakeServer();
    const id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const item = buildCreateItem(id, 'note', { title: 'Durable note', body: 'hello', status: 'active' });
    const m = mutation({ op: 'create', type: 'note', id, baseVersion: 0, patch: { title: 'Durable note', body: 'hello', status: 'active' } });
    await enqueueMutation(db, { workspaceId: WS, mutation: m, baseItem: null, localItem: item });

    server.loseNextResponse = true;
    const first = await syncNow(db, server, WS);
    expect(first.aborted).toBe(true);
    expect(first.pending).toBe(1);
    expect(server.store.get(id)?.version).toBe(1);

    const second = await syncNow(db, server, WS);
    expect(second.replayed).toBe(1);
    expect(second.pending).toBe(0);
    expect(server.store.size).toBe(1);
    expect(server.store.get(id)?.version).toBe(1);
    expect(await listQueue(db, WS)).toEqual([]);
  });

  it('contains partial failures: independent changes sync, failed and dependent changes stay queued', async () => {
    const server = new FakeServer();
    const idBad = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const idGood = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const bad = buildCreateItem(idBad, 'task', { title: 'Bad item', status: 'todo' });
    const badEdit = applyPatchToItem(bad, { title: 'Bad item 2' });
    const good = buildCreateItem(idGood, 'task', { title: 'Good item', status: 'todo' });
    const mBad = mutation({ op: 'create', type: 'task', id: idBad, baseVersion: 0, patch: { title: 'Bad item', status: 'todo' } });
    const mBadEdit = mutation({ op: 'update', type: 'task', id: idBad, baseVersion: 1, patch: { title: 'Bad item 2' } });
    const mGood = mutation({ op: 'create', type: 'task', id: idGood, baseVersion: 0, patch: { title: 'Good item', status: 'todo' } });
    await enqueueMutation(db, { workspaceId: WS, mutation: mBad, baseItem: null, localItem: bad });
    await enqueueMutation(db, { workspaceId: WS, mutation: mBadEdit, baseItem: bad, localItem: badEdit });
    await enqueueMutation(db, { workspaceId: WS, mutation: mGood, baseItem: null, localItem: good });

    const summary = await syncNow(db, server, WS);
    expect(summary.pushed).toBe(1);
    expect(summary.failed).toBe(1);
    expect(server.store.has(idGood)).toBe(true);
    expect(server.store.has(idBad)).toBe(false);
    expect(server.calls).not.toContain(mBadEdit.mutationId);
    const queue = await listQueue(db, WS);
    expect(queue).toHaveLength(2);
    expect(queue.find((q) => q.mutationId === mBad.mutationId)?.status).toBe('failed');
    expect(queue.find((q) => q.mutationId === mBadEdit.mutationId)?.status).toBe('pending');
  });

  it('preserves both versions on conflict and resolves with server, mine, and merge', async () => {
    const server = new FakeServer();
    const id = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const base = seedItem({ id, type: 'note', title: 'Shared note', body: 'Base text.', version: 1 });
    server.seed({ ...base, body: 'Server edit.', version: 2, updatedAt: '2026-12-14T09:30:00.000Z' });
    await cacheItems(db, WS, [base]);
    const local = applyPatchToItem(base, { title: 'Local title', body: 'Local edit.' });
    const m = mutation({ op: 'update', type: 'note', id, baseVersion: 1, patch: { title: 'Local title', body: 'Local edit.' } });
    await enqueueMutation(db, { workspaceId: WS, mutation: m, baseItem: base, localItem: local });

    const summary = await syncNow(db, server, WS);
    expect(summary.conflicts).toBe(1);
    expect(await listQueue(db, WS)).toEqual([]);
    const conflicts = await listConflicts(db, WS);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].localItem?.body).toBe('Local edit.');
    expect(conflicts[0].serverItem.body).toBe('Server edit.');
    expect(server.store.get(id)?.body).toBe('Server edit.');
    expect((await getCachedItems(db, WS))[0]?.body).toBe('Local edit.');

    // Merge: local title + both bodies survive.
    await resolveConflict(db, WS, conflicts[0].key, 'merge');
    expect(await listConflicts(db, WS)).toEqual([]);
    await syncNow(db, server, WS);
    expect(server.store.get(id)?.title).toBe('Local title');
    expect(server.store.get(id)?.body).toContain('Local edit.');
    expect(server.store.get(id)?.body).toContain('Server edit.');
    expect(server.store.get(id)?.body).toContain('--- Server version ---');
  });

  it('resolves a conflict by keeping mine on the server version', async () => {
    const server = new FakeServer();
    const id = '10101010-1010-4101-8101-101010101010';
    const base = seedItem({ id, type: 'task', title: 'Original', version: 1 });
    server.seed({ ...base, title: 'Changed elsewhere', version: 2 });
    const local = applyPatchToItem(base, { title: 'My title' });
    const m = mutation({ op: 'update', type: 'task', id, baseVersion: 1, patch: { title: 'My title' } });
    await enqueueMutation(db, { workspaceId: WS, mutation: m, baseItem: base, localItem: local });
    await syncNow(db, server, WS);
    const [conflict] = await listConflicts(db, WS);
    await resolveConflict(db, WS, conflict.key, 'mine');
    const summary = await syncNow(db, server, WS);
    expect(summary.pushed).toBe(1);
    expect(server.store.get(id)?.title).toBe('My title');
    expect(server.store.get(id)?.version).toBe(3);
    expect((await getCachedItems(db, WS))[0]?.title).toBe('My title');
  });

  it('applies change-cursor pulls including soft-delete and purge tombstones', async () => {
    const server = new FakeServer();
    const a = seedItem({ id: '20202020-2020-4202-8202-202020202020', type: 'task', title: 'Task A', version: 1 });
    const b = seedItem({ id: '30303030-3030-4303-8303-303030303030', type: 'note', title: 'Note B', version: 1 });
    server.seed(a);
    server.seed(b);

    const first = await pullChanges(db, server, WS);
    expect(first.pulled).toBe(2);
    expect(first.cursor).toBe(2);
    expect(await getCursor(db, WS)).toBe(2);
    expect((await getCachedItems(db, WS)).map((i) => i.title).sort()).toEqual(['Note B', 'Task A']);

    server.seq += 1;
    server.tombstones.push({ seq: server.seq, item: { ...a, version: 0, deletedAt: '2026-12-14T11:00:00.000Z' } });
    server.store.delete(a.id);
    server.seqById.delete(a.id);
    server.seed({ ...b, deletedAt: '2026-12-14T11:00:00.000Z', version: 2 });

    const second = await pullChanges(db, server, WS);
    expect(second.cursor).toBe(4);
    expect(await getCachedItems(db, WS)).toEqual([]);
  });

  it('clears all offline data on logout cleanup and on account switch', async () => {
    const server = new FakeServer();
    const item = seedItem({ id: '40404040-4040-4404-8404-404040404040', type: 'task', title: 'Private task' });
    server.seed(item);
    await pullChanges(db, server, WS);
    await enqueueMutation(db, {
      workspaceId: WS,
      mutation: mutation({ op: 'update', type: 'task', id: item.id, baseVersion: 1, patch: { title: 'Edited offline' } }),
      baseItem: item,
      localItem: applyPatchToItem(item, { title: 'Edited offline' }),
    });
    localStorage.setItem('akashi-offline:ws:' + WS, '1');

    expect(await ensureOwner(db, 'user-1')).toBe(false);
    await clearAllOfflineData(db);
    clearOfflineSettings();
    expect(await getCachedItems(db, WS)).toEqual([]);
    expect(await listQueue(db, WS)).toEqual([]);
    expect(await listConflicts(db, WS)).toEqual([]);
    expect(await getCursor(db, WS)).toBe(0);
    expect(localStorage.getItem('akashi-offline:ws:' + WS)).toBeNull();
    expect(await getStatusCounts(db, WS)).toEqual({ pending: 0, failed: 0, conflicts: 0 });

    // A different account signing in wipes anything left behind.
    await cacheItems(db, WS, [item]);
    expect(await ensureOwner(db, 'user-2')).toBe(true);
    expect(await getCachedItems(db, WS)).toEqual([]);
  });

  it('replays 100 queued mutations without duplicates (PERF-11 budget)', async () => {
    const server = new FakeServer();
    for (let i = 0; i < 100; i += 1) {
      const id = `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const item = buildCreateItem(id, 'task', { title: `Bulk ${i}`, status: 'todo' });
      await enqueueMutation(db, {
        workspaceId: WS,
        mutation: mutation({ op: 'create', type: 'task', id, baseVersion: 0, patch: { title: `Bulk ${i}`, status: 'todo' } }),
        baseItem: null,
        localItem: item,
      });
    }
    const started = Date.now();
    const summary = await syncNow(db, server, WS);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(30_000);
    expect(summary.pushed).toBe(100);
    expect(summary.pending).toBe(0);
    expect(server.store.size).toBe(100);
    expect(new Set(server.calls).size).toBe(100);
  }, 60_000);
});

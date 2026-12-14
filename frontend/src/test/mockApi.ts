import { api } from '../api/client';
import type { Item } from '../api/types';

export interface MockCall {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

export interface MockController {
  calls: MockCall[];
  forceConflictOnNextPatch: boolean;
  items: (collection: string) => Item[];
  restore: () => void;
}

const COLLECTION_TYPE: Record<string, string> = {
  tasks: 'task',
  notes: 'note',
  projects: 'project',
  inbox: 'inbox',
};

function manilaToday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function shiftDate(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function makeItem(partial: Partial<Item> & { id: string; type: string; title: string }): Item {
  const now = '2026-12-14T09:00:00.000Z';
  return {
    body: '',
    data: {},
    status: null,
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
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function errorResponse(status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response {
  return jsonResponse(status, { error: { code, message, requestId: 'req-test-1', ...extra } });
}

export function installMockFetch(): MockController {
  const today = manilaToday();
  const yesterday = shiftDate(today, -1);
  const tomorrow = shiftDate(today, 3);

  const workspaces = [
    {
      id: 'ws-1',
      name: 'Personal',
      kind: 'personal',
      timezone: 'Asia/Manila',
      currency: 'PHP',
      archivedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
    },
  ];
  const me: Record<string, unknown> = {
    id: 'user-1',
    email: 'owner@example.test',
    theme: 'dark',
    locale: 'en-PH',
    defaultWorkspaceId: 'ws-1',
  };

  const store: Record<string, Item[]> = {
    tasks: [
      makeItem({ id: 'task-overdue', type: 'task', title: 'Pay electricity bill', status: 'todo', priority: 3, dueDate: yesterday, tags: ['bills'] }),
      makeItem({ id: 'task-today', type: 'task', title: 'Write weekly review', status: 'todo', priority: 2, dueDate: today, projectId: 'proj-1', tags: ['work'] }),
      makeItem({ id: 'task-upcoming', type: 'task', title: 'Book flights', status: 'in_progress', priority: 1, dueDate: tomorrow }),
      makeItem({ id: 'task-done', type: 'task', title: 'Submit timesheet', status: 'done', priority: 1, dueDate: today, projectId: 'proj-1', completedAt: '2026-12-14T08:00:00.000Z' }),
      makeItem({
        id: 'task-recurring',
        type: 'task',
        title: 'Water plants',
        status: 'todo',
        dueDate: today,
        data: { recurrence: { rrule: 'FREQ=WEEKLY;INTERVAL=1' } },
      }),
      makeItem({ id: 'task-parent', type: 'task', title: 'Plan birthday dinner', status: 'todo' }),
      makeItem({ id: 'task-sub', type: 'task', title: 'Book restaurant', status: 'todo', parentId: 'task-parent' }),
    ],
    notes: [
      makeItem({
        id: 'note-1',
        type: 'note',
        title: 'Reading notes',
        body: 'Ideas from the chapter on archives.',
        status: 'active',
        pinned: true,
        tags: ['research'],
        data: {
          format: 'tiptap',
          content: {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Ideas from the chapter on archives.' }] },
            ],
          },
        },
      }),
      makeItem({ id: 'note-2', type: 'note', title: 'Travel checklist', body: 'Passport, charger, adapter.', status: 'active', tags: ['travel'] }),
    ],
    projects: [
      makeItem({ id: 'proj-1', type: 'project', title: 'Home studio', body: 'Desk setup and storage.', status: 'active', dueDate: shiftDate(today, 14) }),
      makeItem({ id: 'proj-2', type: 'project', title: 'Side project', body: 'Experiments.', status: 'on_hold' }),
    ],
    inbox: [
      makeItem({ id: 'inbox-1', type: 'inbox', title: 'Idea: gift for Ana', body: 'Handmade notebook?', status: 'captured', createdAt: '2026-12-14T07:00:00.000Z' }),
    ],
  };

  const links: Record<string, unknown>[] = [
    { id: 'link-1', workspaceId: 'ws-1', sourceId: 'note-1', targetId: 'task-today', relation: 'related', label: 'Evidence', createdAt: '2026-12-14T09:00:00.000Z' },
  ];
  const revisions: Record<string, unknown>[] = [
    { id: 'rev-1', workspaceId: 'ws-1', itemId: 'note-1', version: 1, title: 'Reading notes', body: 'First draft.', data: {}, actorId: 'user-1', createdAt: '2026-12-13T09:00:00.000Z' },
  ];

  const calls: MockCall[] = [];
  let counter = 100;
  const controller: MockController = {
    calls,
    forceConflictOnNextPatch: false,
    items: (collection: string) => store[collection] ?? [],
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };

  const snapshotRevision = (item: Item) => {
    revisions.push({
      id: `rev-${item.id}-v${item.version}-${counter++}`,
      workspaceId: 'ws-1',
      itemId: item.id,
      version: item.version,
      title: item.title,
      body: item.body,
      data: item.data,
      actorId: 'user-1',
      createdAt: new Date().toISOString(),
    });
  };

  const conflict = (item: Item) =>
    errorResponse(409, 'version_conflict', 'The item changed since you loaded it.', { current: item });

  const findItem = (collection: string, id: string) => (store[collection] ?? []).find((i) => i.id === id);

  const advanceDue = (due: string | null, data: Record<string, unknown>): string | null => {
    const rec = data.recurrence;
    if (!due || !rec || typeof rec !== 'object') return due;
    const r = rec as Record<string, unknown>;
    const rrule = typeof r.rrule === 'string' ? r.rrule : '';
    const freq = (/FREQ=(DAILY|WEEKLY|MONTHLY)/i.exec(rrule)?.[1] ?? '').toLowerCase();
    const intMatch = /INTERVAL=(\d+)/i.exec(rrule);
    const interval = intMatch ? Math.max(1, Number(intMatch[1])) : typeof r.interval === 'number' ? r.interval : 1;
    if (freq === 'daily') return shiftDate(due, interval);
    if (freq === 'weekly') return shiftDate(due, 7 * interval);
    if (freq === 'monthly') {
      const d = new Date(`${due}T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + interval);
      return d.toISOString().slice(0, 10);
    }
    return due;
  };

  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: Record<string, unknown> | null = null;
    if (typeof init?.body === 'string' && init.body) {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = null;
      }
    }
    calls.push({ method, path: url.pathname, body });
    const seg = url.pathname.split('/').filter(Boolean);
    const q = url.searchParams;

    if (url.pathname === '/api/v1/config' && method === 'GET') {
      return jsonResponse(200, { authUrl: 'http://localhost:59999', anonKey: 'test-anon-key', appName: 'Akashi' });
    }
    if (url.pathname === '/api/v1/me') {
      if (method === 'GET') return jsonResponse(200, me);
      if (method === 'PATCH') {
        Object.assign(me, body ?? {});
        return jsonResponse(200, me);
      }
    }
    if (url.pathname === '/api/v1/workspaces') {
      if (method === 'GET') return jsonResponse(200, { workspaces });
      if (method === 'POST') {
        const ws = {
          id: `ws-new-${counter++}`,
          name: String(body?.name ?? 'Workspace'),
          kind: String(body?.kind ?? 'personal'),
          timezone: String(body?.timezone ?? 'Asia/Manila'),
          currency: String(body?.currency ?? 'PHP'),
          archivedAt: null,
          createdAt: new Date().toISOString(),
        };
        workspaces.push(ws);
        return jsonResponse(201, ws);
      }
    }
    if (seg[0] === 'api' && seg[2] === 'workspaces' && seg[4] === undefined && seg[3]) {
      const ws = workspaces.find((w) => w.id === seg[3]);
      if (!ws) return errorResponse(404, 'not_found', 'Workspace not found.');
      if (method === 'PATCH') {
        Object.assign(ws, body ?? {});
        return jsonResponse(200, ws);
      }
    }

    if (!(seg[0] === 'api' && seg[2] === 'workspaces' && seg[3])) {
      return errorResponse(404, 'not_found', `No mock route for ${method} ${url.pathname}`);
    }
    const rest = seg.slice(4);

    if (rest.length === 1 && rest[0] === 'dashboard') {
      const tasks = store.tasks.filter((t) => !t.deletedAt);
      const byDue = (a: Item, b: Item) => String(a.dueDate ?? '').localeCompare(String(b.dueDate ?? ''));
      const openTask = (t: Item) => !['done', 'completed'].includes(String(t.status ?? '').toLowerCase());
      return jsonResponse(200, {
        today: tasks.filter((t) => t.dueDate === today && openTask(t)).sort(byDue),
        overdue: tasks.filter((t) => t.dueDate && t.dueDate < today && openTask(t)).sort(byDue),
        upcoming: tasks.filter((t) => t.dueDate && t.dueDate > today && openTask(t)).sort(byDue),
        inboxCount: store.inbox.filter((i) => !i.deletedAt).length,
        activeProjects: store.projects.filter((p) => p.status === 'active' && !p.deletedAt),
        pinnedNotes: store.notes.filter((n) => n.pinned && !n.deletedAt),
      });
    }

    if (rest.length === 1 && rest[0] === 'search') {
      const needle = (q.get('q') ?? '').toLowerCase();
      const type = q.get('type') ?? '';
      const tag = q.get('tag') ?? '';
      const results: { item: Item; excerpt: string; rank: number }[] = [];
      for (const coll of Object.keys(store)) {
        for (const item of store[coll]) {
          if (item.deletedAt) continue;
          if (type && item.type !== type) continue;
          if (tag && !item.tags.includes(tag)) continue;
          if (needle && !`${item.title} ${item.body}`.toLowerCase().includes(needle)) continue;
          results.push({ item, excerpt: item.body.slice(0, 120), rank: 1 });
        }
      }
      return jsonResponse(200, { results, nextCursor: null });
    }

    if (rest.length === 1 && rest[0] === 'tags') {
      const names = Array.from(new Set(Object.values(store).flatMap((items) => items.flatMap((i) => i.tags))));
      return jsonResponse(200, { tags: names });
    }

    if (rest[0] === 'links') {
      if (method === 'POST' && rest.length === 1) {
        const link = {
          id: `link-${counter++}`,
          workspaceId: 'ws-1',
          sourceId: body?.sourceId ?? '',
          targetId: body?.targetId ?? '',
          relation: body?.relation ?? 'related',
          label: body?.label ?? null,
          createdAt: new Date().toISOString(),
        };
        if (link.sourceId === link.targetId) return errorResponse(422, 'validation', 'A link needs two different items.');
        links.push(link);
        return jsonResponse(201, link);
      }
      if (method === 'DELETE' && rest[1]) {
        const idx = links.findIndex((l) => l.id === rest[1]);
        if (idx >= 0) links.splice(idx, 1);
        return new Response(null, { status: 204 });
      }
    }

    if (rest[0] === 'items' && rest[2] === 'links' && method === 'GET') {
      const id = decodeURIComponent(rest[1]);
      return jsonResponse(200, {
        outgoing: links.filter((l) => l.sourceId === id),
        incoming: links.filter((l) => l.targetId === id),
      });
    }

    const collection = rest[0];
    if (!COLLECTION_TYPE[collection]) {
      return errorResponse(404, 'not_found', `No mock route for ${method} ${url.pathname}`);
    }
    const collItems = store[collection];

    if (rest.length === 1) {
      if (method === 'GET') {
        const trash = q.get('trash') === 'true';
        let items = collItems.filter((i) => (trash ? Boolean(i.deletedAt) : !i.deletedAt));
        const status = q.get('status');
        if (status) items = items.filter((i) => i.status === status);
        const projectId = q.get('projectId');
        if (projectId) items = items.filter((i) => i.projectId === projectId);
        const parentId = q.get('parentId');
        if (parentId) items = items.filter((i) => i.parentId === parentId);
        const tag = q.get('tag');
        if (tag) items = items.filter((i) => i.tags.includes(tag));
        if (q.get('pinned') === 'true') items = items.filter((i) => i.pinned);
        const needle = (q.get('q') ?? '').toLowerCase();
        if (needle) items = items.filter((i) => `${i.title} ${i.body}`.toLowerCase().includes(needle));
        return jsonResponse(200, { items, nextCursor: null });
      }
      if (method === 'POST') {
        const item: Item = makeItem({
          id: `item-${counter++}`,
          type: COLLECTION_TYPE[collection],
          title: typeof body?.title === 'string' ? body.title : '',
          body: typeof body?.body === 'string' ? body.body : '',
          data: (body?.data as Record<string, unknown>) ?? {},
          status: typeof body?.status === 'string' ? body.status : null,
          priority: typeof body?.priority === 'number' ? body.priority : null,
          projectId: typeof body?.projectId === 'string' ? body.projectId : null,
          parentId: typeof body?.parentId === 'string' ? body.parentId : null,
          startDate: typeof body?.startDate === 'string' ? body.startDate : null,
          dueDate: typeof body?.dueDate === 'string' ? body.dueDate : null,
          pinned: body?.pinned === true,
          tags: Array.isArray(body?.tags) ? (body.tags as string[]) : [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        collItems.unshift(item);
        return jsonResponse(201, item);
      }
    }

    const id = decodeURIComponent(rest[1] ?? '');
    const item = findItem(collection, id);
    if (!item) return errorResponse(404, 'not_found', 'Item not found.');

    if (rest.length === 2 && method === 'GET') return jsonResponse(200, item);

    if (rest.length === 2 && method === 'PATCH') {
      if (controller.forceConflictOnNextPatch) {
        controller.forceConflictOnNextPatch = false;
        item.version += 1;
        item.title = `${item.title} (server edit)`;
        item.updatedAt = new Date().toISOString();
        return conflict(item);
      }
      if (body?.version !== item.version) return conflict(item);
      if (collection === 'notes') snapshotRevision(item);
      for (const key of ['title', 'body', 'status', 'priority', 'projectId', 'parentId', 'startDate', 'dueDate', 'startAt', 'endAt', 'pinned', 'tags', 'data', 'archivedAt'] as const) {
        if (body && key in body) {
          (item as unknown as Record<string, unknown>)[key] = body[key];
        }
      }
      item.version += 1;
      item.updatedAt = new Date().toISOString();
      return jsonResponse(200, item);
    }

    if (rest.length === 2 && method === 'DELETE') {
      if (body?.version !== undefined && body.version !== item.version) return conflict(item);
      item.deletedAt = new Date().toISOString();
      item.version += 1;
      return jsonResponse(200, item);
    }

    if (rest.length === 3 && rest[2] === 'restore' && method === 'POST') {
      if (body?.version !== undefined && body.version !== item.version) return conflict(item);
      item.deletedAt = null;
      item.version += 1;
      return jsonResponse(200, item);
    }

    if (rest.length === 3 && rest[2] === 'purge' && method === 'POST') {
      const idx = collItems.findIndex((i) => i.id === id);
      if (idx >= 0) collItems.splice(idx, 1);
      return jsonResponse(200, {});
    }

    if (collection === 'tasks' && rest.length === 3 && rest[2] === 'complete' && method === 'POST') {
      if (body?.version !== undefined && body.version !== item.version) return conflict(item);
      if (!(item.status === 'done' || item.completedAt)) {
        item.status = 'done';
        item.completedAt = new Date().toISOString();
        item.version += 1;
        if (item.data.recurrence) {
          const next = makeItem({
            id: `item-${counter++}`,
            type: 'task',
            title: item.title,
            body: item.body,
            data: item.data,
            status: 'todo',
            priority: item.priority,
            projectId: item.projectId,
            tags: [...item.tags],
            dueDate: advanceDue(item.dueDate, item.data),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          collItems.unshift(next);
        }
      }
      return jsonResponse(200, item);
    }

    if (collection === 'tasks' && rest.length === 3 && rest[2] === 'reopen' && method === 'POST') {
      if (body?.version !== undefined && body.version !== item.version) return conflict(item);
      item.status = 'todo';
      item.completedAt = null;
      item.version += 1;
      return jsonResponse(200, item);
    }

    if (collection === 'inbox' && rest.length === 3 && rest[2] === 'convert' && method === 'POST') {
      const existingId = item.data.convertedId;
      if (typeof existingId === 'string') {
        for (const coll of Object.keys(store)) {
          const found = store[coll].find((i) => i.id === existingId);
          if (found) return jsonResponse(200, found);
        }
      }
      const targetType = typeof body?.type === 'string' ? body.type : 'task';
      const targetColl = Object.keys(COLLECTION_TYPE).find((c) => COLLECTION_TYPE[c] === targetType) ?? 'tasks';
      const created = makeItem({
        id: `item-${counter++}`,
        type: targetType,
        title: item.title,
        body: item.body,
        tags: [...item.tags],
        status: { task: 'todo', note: 'active', project: 'planning', inbox: 'captured' }[targetType] ?? 'todo',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      store[targetColl].unshift(created);
      item.data = { ...item.data, convertedId: created.id };
      item.status = 'processed';
      item.version += 1;
      return jsonResponse(201, created);
    }

    if (collection === 'notes' && rest[2] === 'revisions') {
      if (rest.length === 3 && method === 'GET') {
        return jsonResponse(200, { revisions: revisions.filter((r) => r.itemId === id) });
      }
      if (rest.length === 5 && rest[4] === 'restore' && method === 'POST') {
        const rev = revisions.find((r) => r.id === rest[3] && r.itemId === id);
        if (!rev) return errorResponse(404, 'not_found', 'Revision not found.');
        snapshotRevision(item);
        item.title = String(rev.title ?? item.title);
        item.body = String(rev.body ?? item.body);
        item.data = (rev.data as Record<string, unknown>) ?? {};
        item.version += 1;
        item.updatedAt = new Date().toISOString();
        return jsonResponse(200, item);
      }
    }

    return errorResponse(404, 'not_found', `No mock route for ${method} ${url.pathname}`);
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;
  api.setTokenGetter(async () => 'test-token');
  return controller;
}

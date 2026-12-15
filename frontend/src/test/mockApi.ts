import { api } from '../api/client';
import { buildCsv } from '../lib/csv';
import { addDaysISO, addMonthsISO, isValidISODate } from '../lib/dates';
import { computeStreaks } from '../lib/habits';
import { minorToDecimalString } from '../lib/money';
import type { Item } from '../api/types';

export interface MockCall {
  method: string;
  path: string;
  search?: string;
  body: Record<string, unknown> | null;
}

export interface MockController {
  calls: MockCall[];
  forceConflictOnNextPatch: boolean;
  items: (collection: string) => Item[];
  setLocale: (value: string) => void;
  restore: () => void;
}

const COLLECTION_TYPE: Record<string, string> = {
  tasks: 'task',
  notes: 'note',
  projects: 'project',
  inbox: 'inbox',
  events: 'event',
  journal: 'journal',
  bookmarks: 'bookmark',
  documents: 'document',
  decisions: 'decision',
  habits: 'habit',
  goals: 'goal',
  milestones: 'milestone',
  expenses: 'expense',
  learning: 'learning',
  sessions: 'session',
};

/** Mirrors backend/internal/registry statuses; invalid statuses are 422. */
const VALID_STATUSES: Record<string, string[]> = {
  task: ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'],
  note: ['draft', 'active'],
  project: ['planning', 'active', 'on_hold', 'completed', 'cancelled'],
  inbox: ['captured', 'processed'],
  event: ['scheduled', 'completed', 'cancelled'],
  journal: ['draft', 'published'],
  bookmark: ['unread', 'reading', 'saved'],
  document: ['uploading', 'ready', 'failed'],
  decision: ['proposed', 'accepted', 'superseded', 'rejected'],
  habit: ['active', 'paused'],
  goal: ['active', 'achieved', 'abandoned'],
  milestone: ['pending', 'achieved', 'missed'],
  expense: ['pending', 'recorded'],
  learning: ['planned', 'in_progress', 'completed', 'paused'],
  session: ['planned', 'completed', 'cancelled'],
};

const DEFAULT_STATUS: Record<string, string> = {
  task: 'todo',
  note: 'active',
  project: 'planning',
  inbox: 'captured',
  event: 'scheduled',
  journal: 'draft',
  bookmark: 'unread',
  document: 'uploading',
  decision: 'proposed',
  habit: 'active',
  goal: 'active',
  milestone: 'pending',
  expense: 'recorded',
  learning: 'planned',
  session: 'planned',
};

const DOCUMENT_ALLOWLIST = [
  '.pdf',
  '.txt',
  '.md',
  '.csv',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
];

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
      makeItem({ id: 'task-overdue', type: 'task', title: 'Pay electricity bill', status: 'todo', priority: 3, dueDate: yesterday, tags: ['bills'], position: 1024 }),
      makeItem({ id: 'task-today', type: 'task', title: 'Write weekly review', status: 'todo', priority: 2, dueDate: today, projectId: 'proj-1', tags: ['work'], position: 2048 }),
      makeItem({ id: 'task-upcoming', type: 'task', title: 'Book flights', status: 'in_progress', priority: 1, dueDate: tomorrow, position: 1024 }),
      makeItem({ id: 'task-done', type: 'task', title: 'Submit timesheet', status: 'done', priority: 1, dueDate: today, projectId: 'proj-1', completedAt: '2026-12-14T08:00:00.000Z', position: 1024 }),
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
    events: [
      makeItem({
        id: 'event-1',
        type: 'event',
        title: 'Dentist appointment',
        status: 'scheduled',
        startAt: `${shiftDate(today, 1)}T02:00:00.000Z`,
        endAt: `${shiftDate(today, 1)}T03:00:00.000Z`,
      }),
      makeItem({
        id: 'event-recurring',
        type: 'event',
        title: 'Team standup',
        status: 'scheduled',
        startAt: `${today}T01:00:00.000Z`,
        endAt: `${today}T01:30:00.000Z`,
        data: { recurrence: { rrule: 'FREQ=WEEKLY;INTERVAL=1' } },
      }),
      makeItem({
        id: 'event-allday',
        type: 'event',
        title: 'Public holiday',
        status: 'scheduled',
        startDate: today,
        data: { endDate: today },
      }),
    ],
    journal: [
      makeItem({ id: 'journal-today', type: 'journal', title: `Journal — ${today}`, body: 'Shipped the prototype and went for a walk.', status: 'published', startDate: today }),
      makeItem({ id: 'journal-yesterday', type: 'journal', title: `Journal — ${yesterday}`, body: 'Quiet day of reading.', status: 'published', startDate: yesterday }),
    ],
    bookmarks: [
      makeItem({
        id: 'bookmark-1',
        type: 'bookmark',
        title: 'Akashi architecture notes',
        body: 'Reference article on storage.',
        status: 'saved',
        projectId: 'proj-1',
        tags: ['research'],
        data: { url: 'https://example.com/akashi/architecture' },
      }),
      makeItem({
        id: 'bookmark-2',
        type: 'bookmark',
        title: 'Example recipes',
        body: 'Weeknight ideas.',
        status: 'unread',
        tags: ['cooking'],
        data: { url: 'https://example.com/recipes' },
      }),
    ],
    documents: [
      makeItem({
        id: 'doc-1',
        type: 'document',
        title: 'Studio floor plan',
        status: 'ready',
        projectId: 'proj-1',
        data: { filename: 'floor-plan.pdf', contentType: 'application/pdf', size: 204800, sha256: 'a'.repeat(64) },
      }),
    ],
    decisions: [
      makeItem({
        id: 'decision-1',
        type: 'decision',
        title: 'Choose hosting region',
        body: 'We need low latency for the owner in Manila.',
        status: 'accepted',
        data: {
          alternatives: ['Singapore', 'Frankfurt'],
          rationale: 'Singapore is closest to the primary user.',
          outcome: 'Singapore',
          reviewDate: shiftDate(today, 90),
        },
      }),
    ],
    habits: [
      makeItem({ id: 'habit-1', type: 'habit', title: 'Morning walk', body: 'Thirty minutes outside.', status: 'active', data: { frequency: 'daily' } }),
      makeItem({ id: 'habit-2', type: 'habit', title: 'Read 20 pages', status: 'active', data: { frequency: 'daily' } }),
    ],
    goals: [
      makeItem({ id: 'goal-1', type: 'goal', title: 'Run a 10k race', body: 'Regain fitness steadily.', status: 'active', dueDate: shiftDate(today, 30), data: { progress: 40 } }),
    ],
    milestones: [
      makeItem({ id: 'ms-1', type: 'milestone', title: 'Run 5k without stopping', status: 'achieved', parentId: 'goal-1' }),
      makeItem({ id: 'ms-2', type: 'milestone', title: 'Run the 10k race', status: 'pending', parentId: 'goal-1', dueDate: shiftDate(today, 30) }),
    ],
    expenses: [
      makeItem({
        id: 'exp-1',
        type: 'expense',
        title: 'Groceries',
        status: 'recorded',
        startDate: today,
        amountMinor: 125050,
        currency: 'PHP',
        tags: ['food'],
        data: { kind: 'expense', category: 'Food' },
      }),
      makeItem({
        id: 'exp-2',
        type: 'expense',
        title: 'Salary',
        status: 'recorded',
        startDate: today,
        amountMinor: 5000000,
        currency: 'PHP',
        data: { kind: 'income', category: 'Income' },
      }),
      makeItem({
        id: 'exp-3',
        type: 'expense',
        title: 'Book store',
        status: 'recorded',
        startDate: today,
        amountMinor: 2599,
        currency: 'USD',
        data: { kind: 'expense', category: 'Books' },
      }),
    ],
    learning: [
      makeItem({ id: 'learn-1', type: 'learning', title: 'TypeScript deep dive', body: 'Generics and narrowing.', status: 'in_progress', data: { kind: 'course', progress: 60 } }),
    ],
    sessions: [
      makeItem({ id: 'sess-1', type: 'session', title: 'Generics workshop', status: 'completed', parentId: 'learn-1', startDate: today, data: { minutes: 45 } }),
    ],
  };

  const links: Record<string, unknown>[] = [
    { id: 'link-1', workspaceId: 'ws-1', sourceId: 'note-1', targetId: 'task-today', relation: 'related', label: 'Evidence', createdAt: '2026-12-14T09:00:00.000Z' },
    { id: 'link-2', workspaceId: 'ws-1', sourceId: 'proj-1', targetId: 'note-1', relation: 'related', label: null, createdAt: '2026-12-14T09:00:00.000Z' },
    { id: 'link-3', workspaceId: 'ws-1', sourceId: 'decision-1', targetId: 'proj-1', relation: 'related', label: null, createdAt: '2026-12-14T09:00:00.000Z' },
    { id: 'link-4', workspaceId: 'ws-1', sourceId: 'bookmark-1', targetId: 'proj-1', relation: 'references', label: null, createdAt: '2026-12-14T09:00:00.000Z' },
    { id: 'link-5', workspaceId: 'ws-1', sourceId: 'goal-1', targetId: 'proj-1', relation: 'related', label: null, createdAt: '2026-12-14T09:00:00.000Z' },
    { id: 'link-6', workspaceId: 'ws-1', sourceId: 'task-upcoming', targetId: 'task-today', relation: 'depends_on', label: null, createdAt: '2026-12-14T09:00:00.000Z' },
  ];
  const activities: Record<string, unknown>[] = [
    { id: 'act-1', action: 'created', itemId: 'task-today', itemType: 'task', title: 'Write weekly review', at: '2026-12-14T09:00:00.000Z', deleted: false },
    { id: 'act-2', action: 'updated', itemId: 'proj-1', itemType: 'project', title: 'Home studio', at: '2026-12-14T08:00:00.000Z', deleted: false },
    { id: 'act-3', action: 'deleted', itemId: 'note-gone', itemType: 'note', title: '', at: '2026-12-13T09:00:00.000Z', deleted: true },
  ];
  const habitLogsStore = new Map<string, Map<string, 'done' | 'skip'>>();
  habitLogsStore.set('habit-1', new Map([
    [today, 'done'],
    [yesterday, 'done'],
  ]));
  habitLogsStore.set('habit-2', new Map([[today, 'skip']]));
  const importedHashes = new Set<string>();
  const revisions: Record<string, unknown>[] = [
    { id: 'rev-1', workspaceId: 'ws-1', itemId: 'note-1', version: 1, title: 'Reading notes', body: 'First draft.', data: {}, actorId: 'user-1', createdAt: '2026-12-13T09:00:00.000Z' },
  ];

  const calls: MockCall[] = [];
  let counter = 100;
  const controller: MockController = {
    calls,
    forceConflictOnNextPatch: false,
    items: (collection: string) => store[collection] ?? [],
    setLocale: (value: string) => {
      me.locale = value;
    },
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

  const recordActivity = (action: string, item: Item) => {
    activities.unshift({
      id: `act-${counter++}`,
      action,
      itemId: item.id,
      itemType: item.type,
      title: action === 'deleted' ? '' : item.title,
      at: new Date().toISOString(),
      deleted: action === 'deleted',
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
    let formData: FormData | null = null;
    if (typeof FormData !== 'undefined' && init?.body instanceof FormData) {
      formData = init.body;
      const fileVal = formData.get('file');
      const fileRec = fileVal instanceof File ? { name: fileVal.name, size: fileVal.size, type: fileVal.type } : null;
      const titleVal = formData.get('title');
      const projectVal = formData.get('projectId');
      body = {
        ...(fileRec ? { file: fileRec } : {}),
        ...(typeof titleVal === 'string' ? { title: titleVal } : {}),
        ...(typeof projectVal === 'string' ? { projectId: projectVal } : {}),
      };
    } else if (typeof init?.body === 'string' && init.body) {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = null;
      }
    }
    calls.push({ method, path: url.pathname, search: url.search, body });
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
        activeProjects: store.projects.filter((p) => ['planning', 'active', 'on_hold'].includes(String(p.status)) && !p.deletedAt),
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

    if (rest.length === 1 && rest[0] === 'graph' && method === 'GET') {
      const all = Object.values(store).flatMap((items) => items.filter((i) => !i.deletedAt));
      const typeFilter = q.get('type') ?? '';
      const relationFilter = q.get('relation') ?? '';
      const root = q.get('root') ?? '';
      const depth = Math.min(3, Math.max(1, Number(q.get('depth') ?? '1') || 1));
      let edges = links
        .filter((l) => (relationFilter ? l.relation === relationFilter : true))
        .map((l) => ({ id: String(l.id), source: String(l.sourceId), target: String(l.targetId), relation: String(l.relation) }));
      let nodes = all.filter((i) => (typeFilter ? i.type === typeFilter : true));
      if (root) {
        const seen = new Set<string>([root]);
        let frontier = [root];
        for (let d = 0; d < depth; d++) {
          const next: string[] = [];
          for (const e of edges) {
            for (const id of frontier) {
              const other = e.source === id ? e.target : e.target === id ? e.source : null;
              if (other && !seen.has(other)) {
                seen.add(other);
                next.push(other);
              }
            }
          }
          frontier = next;
        }
        nodes = nodes.filter((n) => seen.has(n.id));
        edges = edges.filter((e) => seen.has(e.source) && seen.has(e.target));
      } else {
        const ids = new Set(nodes.map((n) => n.id));
        edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
      }
      const truncated = nodes.length > 200 || edges.length > 500;
      return jsonResponse(200, {
        nodes: nodes.slice(0, 200).map((n) => ({ id: n.id, type: n.type, title: n.title })),
        edges: edges.slice(0, 500),
        truncated,
      });
    }

    if (rest.length === 1 && rest[0] === 'calendar' && method === 'GET') {
      const from = (q.get('from') ?? today).slice(0, 10);
      const to = (q.get('to') ?? today).slice(0, 10);
      const entries: Record<string, unknown>[] = [];
      const inRange = (d: string) => d >= from && d <= to;
      for (const ev of store.events.filter((i) => !i.deletedAt)) {
        const rec = (ev.data.recurrence ?? {}) as Record<string, unknown>;
        const rrule = typeof rec.rrule === 'string' ? rec.rrule : '';
        const exdates = new Set(Array.isArray(rec.exdates) ? rec.exdates.filter((x): x is string => typeof x === 'string') : []);
        const overrides = (rec.overrides ?? {}) as Record<string, Record<string, unknown>>;
        const freq = (/FREQ=(DAILY|WEEKLY|MONTHLY)/i.exec(rrule)?.[1] ?? '').toLowerCase();
        const intMatch = /INTERVAL=(\d+)/i.exec(rrule);
        const interval = intMatch ? Math.max(1, Number(intMatch[1])) : 1;
        const timed = Boolean(ev.startAt);
        const anchorDate = timed ? String(ev.startAt).slice(0, 10) : (ev.startDate ?? from);
        const timePart = timed ? String(ev.startAt).slice(10) : '';
        const durationMs = timed && ev.endAt ? new Date(ev.endAt).getTime() - new Date(ev.startAt as string).getTime() : 0;
        const occurrences: string[] = [];
        if (!freq) {
          occurrences.push(anchorDate);
        } else {
          let cur = anchorDate;
          for (let i = 0; i < 400 && cur <= to; i++) {
            if (cur >= from) occurrences.push(cur);
            if (freq === 'daily') cur = addDaysISO(cur, interval);
            else if (freq === 'weekly') cur = addDaysISO(cur, 7 * interval);
            else cur = addMonthsISO(cur, interval);
          }
        }
        for (const occ of occurrences) {
          if (exdates.has(occ)) continue;
          const ov = overrides[occ] ?? {};
          const ovTitle = typeof ov.title === 'string' ? ov.title : ev.title;
          if (timed) {
            const startIso = typeof ov.startAt === 'string' ? ov.startAt : `${occ}${timePart}`;
            const endIso =
              typeof ov.endAt === 'string'
                ? ov.endAt
                : new Date(new Date(startIso).getTime() + durationMs).toISOString();
            entries.push({
              itemId: ev.id, type: 'event', title: ovTitle, startAt: startIso, endAt: endIso,
              allDay: false, recurring: Boolean(freq), occurrence: occ, status: ev.status,
            });
          } else {
            const endDate = typeof ev.data.endDate === 'string' ? ev.data.endDate : occ;
            entries.push({
              itemId: ev.id, type: 'event', title: ovTitle, startDate: occ, endDate,
              allDay: true, recurring: Boolean(freq), occurrence: occ, status: ev.status,
            });
          }
        }
      }
      for (const t of store.tasks.filter((i) => !i.deletedAt && i.dueDate && inRange(i.dueDate))) {
        entries.push({
          itemId: t.id, type: 'task', title: t.title, startDate: t.dueDate, endDate: t.dueDate,
          allDay: true, recurring: false, occurrence: t.dueDate, status: t.status,
          projectId: t.projectId,
          projectName: t.projectId ? store.projects.find((x) => x.id === t.projectId)?.title ?? null : null,
          parentId: t.parentId,
        });
      }
      const projectTitle = (pid: string | null) => (pid ? store.projects.find((x) => x.id === pid)?.title ?? null : null);
      const generic = (
        coll: string, type: string,
        dates: (i: Item) => { start: string; end: string } | null,
      ) => {
        for (const i of store[coll].filter((x) => !x.deletedAt)) {
          const d = dates(i);
          if (!d || d.end < from || d.start > to) continue;
          let projectId = i.projectId;
          if (type === 'session' && i.parentId) projectId = store.learning.find((x) => x.id === i.parentId)?.projectId ?? projectId;
          if (type === 'milestone' && i.parentId) {
            projectId = store.projects.some((x) => x.id === i.parentId)
              ? i.parentId
              : store.goals.find((x) => x.id === i.parentId)?.projectId ?? projectId;
          }
          entries.push({
            itemId: i.id, type, title: i.title,
            startDate: d.start, endDate: d.end, allDay: true, recurring: false,
            occurrence: d.start, status: i.status,
            projectId, projectName: projectTitle(projectId), parentId: i.parentId,
          });
        }
      };
      generic('journal', 'journal', (i) => (i.startDate ? { start: i.startDate, end: i.startDate } : null));
      generic('goals', 'goal', (i) => (i.dueDate ? { start: i.dueDate, end: i.dueDate } : i.startDate ? { start: i.startDate, end: i.startDate } : null));
      generic('milestones', 'milestone', (i) => (i.dueDate ? { start: i.dueDate, end: i.dueDate } : null));
      generic('decisions', 'decision', (i) => {
        const rd = i.data.reviewDate;
        return typeof rd === 'string' && rd ? { start: rd, end: rd } : null;
      });
      generic('sessions', 'session', (i) => (i.startDate ? { start: i.startDate, end: i.startDate } : null));
      generic('expenses', 'expense', (i) => (i.startDate ? { start: i.startDate, end: i.startDate } : i.dueDate ? { start: i.dueDate, end: i.dueDate } : null));
      generic('projects', 'project', (i) => {
        if (i.startDate && i.dueDate) return { start: i.startDate, end: i.dueDate };
        if (i.startDate) return { start: i.startDate, end: i.startDate };
        if (i.dueDate) return { start: i.dueDate, end: i.dueDate };
        return null;
      });
      entries.sort((a, b) => String(a.startAt ?? a.startDate ?? '').localeCompare(String(b.startAt ?? b.startDate ?? '')));
      return jsonResponse(200, { entries });
    }

    if (rest.length === 1 && rest[0] === 'analytics' && method === 'GET') {
      const from = (q.get('from') ?? today).slice(0, 10);
      const to = (q.get('to') ?? today).slice(0, 10);
      const days: string[] = [];
      for (let d = from; d <= to && days.length < 366; d = addDaysISO(d, 1)) days.push(d);
      const dateOf = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
      const tasksIn = store.tasks.filter((t) => !t.deletedAt);
      const created = tasksIn.filter((t) => {
        const d = dateOf(t.createdAt);
        return d >= from && d <= to;
      }).length;
      const completed = tasksIn.filter((t) => {
        const d = dateOf(t.completedAt);
        return d >= from && d <= to;
      }).length;
      const byDay = days.map((date) => ({
        date,
        created: tasksIn.filter((t) => dateOf(t.createdAt) === date).length,
        completed: tasksIn.filter((t) => dateOf(t.completedAt) === date).length,
      }));
      const journalDays = new Set(
        store.journal.filter((j) => !j.deletedAt && j.startDate && j.startDate >= from && j.startDate <= to).map((j) => j.startDate),
      ).size;
      let done = 0;
      let skipped = 0;
      for (const m of habitLogsStore.values()) {
        for (const [date, state] of m) {
          if (date >= from && date <= to) {
            if (state === 'done') done += 1;
            else skipped += 1;
          }
        }
      }
      const learningMinutes = store.sessions
        .filter((s) => !s.deletedAt && s.startDate && s.startDate >= from && s.startDate <= to)
        .reduce((sum, s) => sum + (typeof s.data.minutes === 'number' ? s.data.minutes : 0), 0);
      const expMap = new Map<string, { currency: string; incomeMinor: number; expenseMinor: number }>();
      for (const e of store.expenses.filter((x) => !x.deletedAt && x.startDate && x.startDate >= from && x.startDate <= to)) {
        const cur = e.currency ?? 'PHP';
        const row = expMap.get(cur) ?? { currency: cur, incomeMinor: 0, expenseMinor: 0 };
        if (e.data.kind === 'income') row.incomeMinor += e.amountMinor ?? 0;
        else row.expenseMinor += e.amountMinor ?? 0;
        expMap.set(cur, row);
      }
      return jsonResponse(200, {
        range: { from, to },
        tasks: { created, completed, completionRate: created > 0 ? completed / created : null, byDay },
        journalDays,
        habits: { done, skipped },
        learningMinutes,
        expenses: Array.from(expMap.values()),
      });
    }

    if (rest.length === 1 && rest[0] === 'activity' && method === 'GET') {
      const type = q.get('type') ?? '';
      const from = q.get('from') ?? '';
      const to = q.get('to') ?? '';
      const cursor = q.get('cursor') ?? '';
      let items = activities.filter((a) => {
        if (type && a.itemType !== type) return false;
        const day = String(a.at ?? '').slice(0, 10);
        if (from && day < from) return false;
        if (to && day > to) return false;
        return true;
      });
      if (cursor) {
        const idx = items.findIndex((a) => a.id === cursor);
        if (idx >= 0) items = items.slice(idx + 1);
      }
      const page = items.slice(0, 50);
      return jsonResponse(200, { items: page, nextCursor: items.length > 50 ? String(page[page.length - 1].id) : null });
    }

    if (rest[0] === 'habits' && rest[2] === 'logs') {
      const habitId = decodeURIComponent(rest[1] ?? '');
      const habit = findItem('habits', habitId);
      if (!habit) return errorResponse(404, 'not_found', 'Habit not found.');
      const logsFor = () => habitLogsStore.get(habitId) ?? new Map<string, 'done' | 'skip'>();
      const payload = (from: string, to: string) => {
        const m = logsFor();
        const all = Array.from(m.entries()).map(([date, state]) => ({ date, state }));
        all.sort((a, b) => a.date.localeCompare(b.date));
        const { streak, longestStreak } = computeStreaks(all, today);
        return {
          logs: all.filter((l) => l.date >= from && l.date <= to),
          streak,
          longestStreak,
        };
      };
      if (rest.length === 3 && method === 'GET') {
        return jsonResponse(200, payload(q.get('from') ?? '0000-01-01', q.get('to') ?? '9999-12-31'));
      }
      const logDate = decodeURIComponent(rest[3] ?? '');
      if (!isValidISODate(logDate)) return errorResponse(422, 'validation', 'Invalid log date.');
      if (method === 'PUT') {
        const state = body?.state === 'skip' ? 'skip' : 'done';
        let m = habitLogsStore.get(habitId);
        if (!m) {
          m = new Map();
          habitLogsStore.set(habitId, m);
        }
        m.set(logDate, state);
        return jsonResponse(200, payload('0000-01-01', '9999-12-31'));
      }
      if (method === 'DELETE') {
        habitLogsStore.get(habitId)?.delete(logDate);
        return jsonResponse(200, payload('0000-01-01', '9999-12-31'));
      }
    }

    if (rest[0] === 'documents' && rest[2] === 'download' && method === 'GET') {
      const doc = findItem('documents', decodeURIComponent(rest[1] ?? ''));
      if (!doc || doc.deletedAt) return errorResponse(404, 'not_found', 'Document not found.');
      const filename = typeof doc.data.filename === 'string' ? doc.data.filename : `${doc.title || 'document'}.txt`;
      return new Response(`Mock file contents for ${filename}\n`, {
        status: 200,
        headers: {
          'Content-Type': typeof doc.data.contentType === 'string' ? doc.data.contentType : 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${filename}"`,
        },
      });
    }

    if (rest.length === 2 && rest[0] === 'expenses' && rest[1] === 'export.csv' && method === 'GET') {
      const kind = q.get('kind') ?? '';
      const category = q.get('category') ?? '';
      const currency = q.get('currency') ?? '';
      const from = q.get('from') ?? '';
      const to = q.get('to') ?? '';
      const rows = store.expenses
        .filter((e) => !e.deletedAt)
        .filter((e) => (!kind || e.data.kind === kind))
        .filter((e) => (!category || e.data.category === category))
        .filter((e) => (!currency || e.currency === currency))
        .filter((e) => (!from || (e.startDate ?? '') >= from))
        .filter((e) => (!to || (e.startDate ?? '') <= to))
        .map((e) => [
          e.startDate ?? '',
          e.title,
          String(e.data.kind ?? 'expense'),
          String(e.data.category ?? ''),
          e.currency ?? '',
          e.amountMinor ?? 0,
          minorToDecimalString(e.amountMinor ?? 0, e.currency ?? 'PHP'),
          e.body ?? '',
        ]);
      return new Response(buildCsv(['date', 'title', 'kind', 'category', 'currency', 'amount_minor', 'amount', 'notes'], rows), {
        status: 200,
        headers: { 'Content-Type': 'text/csv;charset=utf-8' },
      });
    }

    if (rest.length === 1 && rest[0] === 'exports' && method === 'POST') {
      // String body, not a Blob: jsdom's Blob has no .stream(), which Node 22's
      // undici Response requires (object.stream is not a function). The zip
      // content type still drives res.blob().type, as a real download would.
      return new Response('PK\x03\x04 mock export manifest.json items.json links.json\n', { status: 200, headers: { 'Content-Type': 'application/zip' } });
    }

    if (rest.length === 1 && rest[0] === 'imports' && method === 'POST') {
      const fileRec = (body?.file ?? {}) as Record<string, unknown>;
      const key = typeof fileRec.name === 'string' ? fileRec.name : `import-${counter}`;
      if (importedHashes.has(key)) {
        return jsonResponse(200, { imported: 0, skipped: 1, errors: [] });
      }
      importedHashes.add(key);
      return jsonResponse(200, { imported: 3, skipped: 0, errors: [] });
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
        if (projectId === 'null') items = items.filter((i) => !i.projectId);
        else if (projectId) items = items.filter((i) => i.projectId === projectId);
        const parentId = q.get('parentId');
        if (parentId) items = items.filter((i) => i.parentId === parentId);
        const tag = q.get('tag');
        if (tag) items = items.filter((i) => i.tags.includes(tag));
        if (q.get('pinned') === 'true') items = items.filter((i) => i.pinned);
        const needle = (q.get('q') ?? '').toLowerCase();
        if (needle) items = items.filter((i) => `${i.title} ${i.body}`.toLowerCase().includes(needle));
        const fromQ = q.get('from');
        const toQ = q.get('to');
        if (fromQ) items = items.filter((i) => String(i.startDate ?? i.dueDate ?? i.data.date ?? '') >= fromQ.slice(0, 10));
        if (toQ) items = items.filter((i) => String(i.startDate ?? i.dueDate ?? i.data.date ?? '') <= toQ.slice(0, 10));
        return jsonResponse(200, { items, nextCursor: null });
      }
      if (method === 'POST') {
        if (collection === 'documents' && formData) {
          const fileVal = formData.get('file');
          if (!(fileVal instanceof File)) return errorResponse(422, 'validation', 'Choose a file to upload.');
          if (fileVal.size > 25 * 1024 * 1024) return errorResponse(413, 'file_too_large', 'That file is too large (25 MiB maximum).');
          const ext = `.${fileVal.name.split('.').pop()?.toLowerCase() ?? ''}`;
          if (!DOCUMENT_ALLOWLIST.includes(ext)) return errorResponse(422, 'file_type_not_allowed', 'That file type is not allowed.');
          const titleVal = formData.get('title');
          const projectVal = formData.get('projectId');
          const doc = makeItem({
            id: `item-${counter++}`,
            type: 'document',
            title: typeof titleVal === 'string' && titleVal.trim() ? titleVal.trim() : fileVal.name,
            status: 'ready',
            projectId: typeof projectVal === 'string' && projectVal ? projectVal : null,
            data: {
              filename: fileVal.name,
              contentType: fileVal.type || 'application/octet-stream',
              size: fileVal.size,
              sha256: 'b'.repeat(64),
            },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          collItems.unshift(doc);
          recordActivity('created', doc);
          return jsonResponse(201, doc);
        }
        const createType = COLLECTION_TYPE[collection];
        if (typeof body?.status === 'string' && !(VALID_STATUSES[createType] ?? []).includes(body.status)) {
          return errorResponse(422, 'validation_failed', 'invalid item', {
            fields: { status: `invalid status for type ${createType}` },
          });
        }
        if (createType === 'bookmark') {
          const url = (body?.data as Record<string, unknown> | undefined)?.url;
          if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
            return errorResponse(422, 'validation_failed', 'invalid item', {
              fields: { 'data.url': 'url is required for bookmarks' },
            });
          }
        }
        if (createType === 'expense') {
          const fields: Record<string, string> = {};
          if (typeof body?.amountMinor !== 'number') fields.amountMinor = 'required for expenses';
          if (typeof body?.currency !== 'string' || !body.currency) fields.currency = 'required for expenses';
          const kind = (body?.data as Record<string, unknown> | undefined)?.kind;
          if (kind !== 'income' && kind !== 'expense') fields['data.kind'] = 'required for expenses';
          if (Object.keys(fields).length > 0) {
            return errorResponse(422, 'validation_failed', 'invalid item', { fields });
          }
        }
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
          startAt: typeof body?.startAt === 'string' ? body.startAt : null,
          endAt: typeof body?.endAt === 'string' ? body.endAt : null,
          startDate: typeof body?.startDate === 'string' ? body.startDate : null,
          dueDate: typeof body?.dueDate === 'string' ? body.dueDate : null,
          amountMinor: typeof body?.amountMinor === 'number' ? body.amountMinor : null,
          currency: typeof body?.currency === 'string' ? body.currency : null,
          position: typeof body?.position === 'number' ? body.position : null,
          pinned: body?.pinned === true,
          tags: Array.isArray(body?.tags) ? (body.tags as string[]) : [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        collItems.unshift(item);
        recordActivity('created', item);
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
      if (typeof body?.status === 'string' && !(VALID_STATUSES[item.type] ?? []).includes(body.status)) {
        return errorResponse(422, 'validation_failed', 'invalid item', {
          fields: { status: `invalid status for type ${item.type}` },
        });
      }
      if (collection === 'notes') snapshotRevision(item);
      const prevStatus = item.status;
      for (const key of ['title', 'body', 'status', 'priority', 'projectId', 'parentId', 'startDate', 'dueDate', 'startAt', 'endAt', 'amountMinor', 'currency', 'pinned', 'tags', 'data', 'archivedAt', 'position'] as const) {
        if (body && key in body) {
          (item as unknown as Record<string, unknown>)[key] = body[key];
        }
      }
      if (item.type === 'task' && typeof body?.status === 'string') {
        const nowDone = body.status === 'done';
        const prevDone = prevStatus === 'done';
        if (nowDone && !prevDone) {
          item.completedAt = new Date().toISOString();
          if (item.data.recurrence) {
            const spawn = makeItem({
              id: `item-${counter++}`, type: 'task', title: item.title, body: item.body,
              data: item.data, status: 'todo', priority: item.priority, projectId: item.projectId,
              tags: [...item.tags], dueDate: advanceDue(item.dueDate, item.data),
              createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
            });
            item.data = { ...item.data, recurrenceSpawnedFor: spawn.id };
            collItems.unshift(spawn);
          }
        } else if (!nowDone && prevDone) {
          item.completedAt = null;
        }
      }
      item.version += 1;
      item.updatedAt = new Date().toISOString();
      recordActivity('updated', item);
      return jsonResponse(200, item);
    }

    if (rest.length === 2 && method === 'DELETE') {
      if (body?.version !== undefined && body.version !== item.version) return conflict(item);
      item.deletedAt = new Date().toISOString();
      item.version += 1;
      recordActivity('deleted', item);
      return jsonResponse(200, item);
    }

    if (rest.length === 3 && rest[2] === 'restore' && method === 'POST') {
      if (body?.version !== undefined && body.version !== item.version) return conflict(item);
      item.deletedAt = null;
      item.version += 1;
      recordActivity('restored', item);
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
      if (typeof body?.version !== 'number') {
        return errorResponse(422, 'validation_failed', 'baseVersion is required', {
          fields: { version: 'required' },
        });
      }
      if (body.version !== item.version) return conflict(item);
      const existingId = item.data.convertedId;
      if (typeof existingId === 'string') {
        for (const coll of Object.keys(store)) {
          const found = store[coll].find((i) => i.id === existingId);
          if (found) return jsonResponse(200, found);
        }
      }
      const targetType = typeof body?.type === 'string' ? body.type : 'task';
      if (['event', 'bookmark', 'document', 'expense'].includes(targetType)) {
        return errorResponse(422, 'validation_failed', 'invalid conversion target', {
          fields: { type: 'invalid conversion target' },
        });
      }
      const targetColl = Object.keys(COLLECTION_TYPE).find((c) => COLLECTION_TYPE[c] === targetType) ?? 'tasks';
      const created = makeItem({
        id: `item-${counter++}`,
        type: targetType,
        title: item.title,
        body: item.body,
        tags: [...item.tags],
        status: DEFAULT_STATUS[targetType] ?? 'todo',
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

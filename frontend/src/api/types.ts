export type ItemType = 'task' | 'note' | 'project' | 'inbox' | (string & {});
export type Collection = 'tasks' | 'notes' | 'projects' | 'inbox' | (string & {});

export interface Item {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  status: string | null;
  priority: number | null;
  projectId: string | null;
  parentId: string | null;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  dueDate: string | null;
  amountMinor: number | null;
  currency: string | null;
  position: number | null;
  pinned: boolean;
  tags: string[];
  completedAt: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  version: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ItemInput {
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
  status?: string | null;
  priority?: number | null;
  projectId?: string | null;
  parentId?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  amountMinor?: number | null;
  currency?: string | null;
  position?: number | null;
  pinned?: boolean;
  tags?: string[];
  archivedAt?: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  kind: string;
  timezone: string;
  currency: string;
  archivedAt: string | null;
  createdAt: string | null;
}

export interface Me {
  id: string;
  email: string | null;
  theme: string | null;
  locale: string | null;
  defaultWorkspaceId: string | null;
}

export interface AppConfig {
  authUrl: string;
  anonKey: string;
  appName: string;
}

export interface Link {
  id: string;
  workspaceId: string | null;
  sourceId: string;
  targetId: string;
  relation: string;
  label: string | null;
  createdAt: string | null;
}

export interface LinksResult {
  outgoing: Link[];
  incoming: Link[];
}

export interface Revision {
  id: string;
  itemId: string;
  version: number;
  title: string;
  body: string;
  data: Record<string, unknown>;
  actorId: string | null;
  createdAt: string | null;
}

export interface Dashboard {
  today: Item[];
  overdue: Item[];
  upcoming: Item[];
  inboxCount: number;
  activeProjects: Item[];
  pinnedNotes: Item[];
}

export interface SearchResult {
  item: Item;
  excerpt: string;
  rank: number;
}

export interface ListParams {
  q?: string;
  status?: string;
  projectId?: string;
  parentId?: string;
  tag?: string;
  from?: string;
  to?: string;
  pinned?: boolean | string;
  archived?: boolean | string;
  trash?: boolean | string;
  sort?: string;
  limit?: number;
  cursor?: string;
}

export class ApiError extends Error {
  status: number;
  code: string;
  requestId: string | null;
  fields: Record<string, string> | null;
  currentItem: Item | null;

  constructor(opts: {
    status: number;
    code: string;
    message: string;
    requestId?: string | null;
    fields?: Record<string, string> | null;
    currentItem?: Item | null;
  }) {
    super(opts.message);
    this.name = 'ApiError';
    this.status = opts.status;
    this.code = opts.code;
    this.requestId = opts.requestId ?? null;
    this.fields = opts.fields ?? null;
    this.currentItem = opts.currentItem ?? null;
  }

  get isVersionConflict(): boolean {
    return this.status === 409 && this.code === 'version_conflict';
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export function normalizeItem(raw: unknown): Item {
  const r = isRecord(raw) ? raw : {};
  const tagsRaw = Array.isArray(r.tags) ? r.tags : [];
  return {
    id: String(r.id ?? ''),
    type: String(r.type ?? ''),
    title: typeof r.title === 'string' ? r.title : '',
    body: typeof r.body === 'string' ? r.body : '',
    data: isRecord(r.data) ? r.data : {},
    status: typeof r.status === 'string' ? r.status : null,
    priority: num(r.priority),
    projectId: str(r.projectId),
    parentId: str(r.parentId),
    startAt: str(r.startAt),
    endAt: str(r.endAt),
    startDate: str(r.startDate),
    dueDate: str(r.dueDate),
    amountMinor: num(r.amountMinor),
    currency: str(r.currency),
    position: num(r.position),
    pinned: r.pinned === true,
    tags: tagsRaw.filter((t): t is string => typeof t === 'string'),
    completedAt: str(r.completedAt),
    archivedAt: str(r.archivedAt),
    deletedAt: str(r.deletedAt),
    version: num(r.version) ?? 0,
    createdAt: str(r.createdAt),
    updatedAt: str(r.updatedAt),
  };
}

export function normalizeList(raw: unknown): { items: Item[]; nextCursor: string | null } {
  if (Array.isArray(raw)) return { items: raw.map(normalizeItem), nextCursor: null };
  const r = isRecord(raw) ? raw : {};
  const arr = Array.isArray(r.items) ? r.items : Array.isArray(r.results) ? r.results : [];
  return {
    items: arr.map(normalizeItem),
    nextCursor: typeof r.nextCursor === 'string' ? r.nextCursor : null,
  };
}

export function normalizeWorkspace(raw: unknown): Workspace {
  const r = isRecord(raw) ? raw : {};
  return {
    id: String(r.id ?? ''),
    name: typeof r.name === 'string' ? r.name : '',
    kind: typeof r.kind === 'string' ? r.kind : 'personal',
    timezone: typeof r.timezone === 'string' ? r.timezone : 'Asia/Manila',
    currency: typeof r.currency === 'string' ? r.currency : 'PHP',
    archivedAt: str(r.archivedAt),
    createdAt: str(r.createdAt),
  };
}

export function normalizeMe(raw: unknown): Me {
  const r = isRecord(raw) ? raw : {};
  const s = isRecord(r.settings) ? r.settings : r;
  return {
    id: String(r.id ?? s.id ?? ''),
    email: str(r.email),
    theme: str(s.theme),
    locale: str(s.locale),
    defaultWorkspaceId: str(s.defaultWorkspaceId),
  };
}

export function normalizeLink(raw: unknown): Link {
  const r = isRecord(raw) ? raw : {};
  return {
    id: String(r.id ?? ''),
    workspaceId: str(r.workspaceId),
    sourceId: String(r.sourceId ?? ''),
    targetId: String(r.targetId ?? ''),
    relation: typeof r.relation === 'string' ? r.relation : 'related',
    label: str(r.label),
    createdAt: str(r.createdAt),
  };
}

export function normalizeLinks(raw: unknown, itemId: string): LinksResult {
  const outgoing: Link[] = [];
  const incoming: Link[] = [];
  const push = (l: Link) => {
    if (l.sourceId === itemId) outgoing.push(l);
    else if (l.targetId === itemId) incoming.push(l);
    else outgoing.push(l);
  };
  if (Array.isArray(raw)) raw.map(normalizeLink).forEach(push);
  else if (isRecord(raw)) {
    const out = Array.isArray(raw.outgoing) ? raw.outgoing : Array.isArray(raw.out) ? raw.out : null;
    const inc = Array.isArray(raw.incoming) ? raw.incoming : Array.isArray(raw.in) ? raw.in : null;
    if (out || inc) {
      (out ?? []).map(normalizeLink).forEach((l) => outgoing.push(l));
      (inc ?? []).map(normalizeLink).forEach((l) => incoming.push(l));
    } else {
      const arr = Array.isArray(raw.links)
        ? raw.links
        : Array.isArray(raw.items)
          ? raw.items
          : [];
      arr.map(normalizeLink).forEach(push);
    }
  }
  return { outgoing, incoming };
}

export function normalizeRevision(raw: unknown): Revision {
  const r = isRecord(raw) ? raw : {};
  return {
    id: String(r.id ?? ''),
    itemId: String(r.itemId ?? ''),
    version: num(r.version) ?? 0,
    title: typeof r.title === 'string' ? r.title : '',
    body: typeof r.body === 'string' ? r.body : '',
    data: isRecord(r.data) ? r.data : {},
    actorId: str(r.actorId),
    createdAt: str(r.createdAt),
  };
}

export function normalizeDashboard(raw: unknown): Dashboard {
  const r = isRecord(raw) ? raw : {};
  const list = (v: unknown): Item[] =>
    Array.isArray(v) ? v.map(normalizeItem) : isRecord(v) && Array.isArray(v.items) ? v.items.map(normalizeItem) : [];
  return {
    today: list(r.today),
    overdue: list(r.overdue),
    upcoming: list(r.upcoming),
    inboxCount: num(r.inboxCount) ?? 0,
    activeProjects: list(r.activeProjects),
    pinnedNotes: list(r.pinnedNotes),
  };
}

export interface CalendarEntry {
  itemId: string;
  type: 'event' | 'task' | string;
  title: string;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  endDate: string | null;
  allDay: boolean;
  recurring: boolean;
  occurrence: string;
  status: string | null;
  projectId: string | null;
  projectName: string | null;
  parentId: string | null;
  /** Frontend-only label for shipped Philippine holidays. */
  holidayKind?: string | null;
}

export function normalizeCalendar(raw: unknown): CalendarEntry[] {
  const r = isRecord(raw) ? raw : {};
  const arr = Array.isArray(raw) ? raw : Array.isArray(r.entries) ? r.entries : Array.isArray(r.items) ? r.items : [];
  return arr.map((x) => {
    const rec = isRecord(x) ? x : {};
    const strOrNull = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
    return {
      itemId: String(rec.itemId ?? rec.id ?? ''),
      type: typeof rec.type === 'string' ? rec.type : 'event',
      title: typeof rec.title === 'string' ? rec.title : '(untitled)',
      startAt: strOrNull(rec.startAt),
      endAt: strOrNull(rec.endAt),
      startDate: strOrNull(rec.startDate),
      endDate: strOrNull(rec.endDate),
      allDay: rec.allDay === true,
      recurring: rec.recurring === true,
      occurrence: typeof rec.occurrence === 'string' ? rec.occurrence : '',
      status: strOrNull(rec.status),
      projectId: strOrNull(rec.projectId),
      projectName: strOrNull(rec.projectName),
      parentId: strOrNull(rec.parentId),
      holidayKind: strOrNull(rec.holidayKind),
    };
  });
}

export interface GraphNode {
  id: string;
  type: string;
  title: string;
  parentId: string | null;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: boolean;
}

export function normalizeGraph(raw: unknown): GraphData {
  const r = isRecord(raw) ? raw : {};
  const nodeArr = Array.isArray(r.nodes) ? r.nodes : [];
  const edgeArr = Array.isArray(r.edges) ? r.edges : [];
  return {
    nodes: nodeArr.map((x) => {
      const rec = isRecord(x) ? x : {};
      return {
        id: String(rec.id ?? ''),
        type: typeof rec.type === 'string' ? rec.type : '',
        title: typeof rec.title === 'string' ? rec.title : '(untitled)',
        parentId: typeof rec.parentId === 'string' && rec.parentId !== '' ? rec.parentId : null,
      };
    }),
    edges: edgeArr.map((x) => {
      const rec = isRecord(x) ? x : {};
      return {
        id: String(rec.id ?? `${rec.sourceId ?? ''}->${rec.targetId ?? ''}`),
        source: String(rec.source ?? rec.sourceId ?? ''),
        target: String(rec.target ?? rec.targetId ?? ''),
        relation: typeof rec.relation === 'string' ? rec.relation : 'related',
      };
    }),
    truncated: r.truncated === true,
  };
}

export interface HabitLogsData {
  logs: { date: string; state: 'done' | 'skip' }[];
  streak: number | null;
  longestStreak: number | null;
}

export function normalizeHabitLogs(raw: unknown): HabitLogsData {
  const r = isRecord(raw) ? raw : {};
  const arr = Array.isArray(raw) ? raw : Array.isArray(r.logs) ? r.logs : Array.isArray(r.items) ? r.items : [];
  return {
    logs: arr
      .map((x) => {
        const rec = isRecord(x) ? x : {};
        return {
          date: typeof rec.date === 'string' ? rec.date : '',
          state: rec.state === 'skip' ? ('skip' as const) : ('done' as const),
        };
      })
      .filter((l) => l.date !== ''),
    streak: num(r.streak),
    longestStreak: num(r.longestStreak),
  };
}

export interface AnalyticsData {
  range: { from: string; to: string };
  tasks: {
    created: number;
    completed: number;
    completionRate: number | null;
    byDay: { date: string; created: number; completed: number }[];
  };
  journalDays: number;
  habits: { done: number; skipped: number };
  learningMinutes: number;
  expenses: { currency: string; incomeMinor: number; expenseMinor: number }[];
}

export function normalizeAnalytics(raw: unknown): AnalyticsData {
  const r = isRecord(raw) ? raw : {};
  const range = isRecord(r.range) ? r.range : {};
  const tasks = isRecord(r.tasks) ? r.tasks : {};
  const byDayRaw = Array.isArray(tasks.byDay) ? tasks.byDay : [];
  const habits = isRecord(r.habits) ? r.habits : {};
  const expensesRaw = Array.isArray(r.expenses) ? r.expenses : [];
  return {
    range: {
      from: typeof range.from === 'string' ? range.from : '',
      to: typeof range.to === 'string' ? range.to : '',
    },
    tasks: {
      created: num(tasks.created) ?? 0,
      completed: num(tasks.completed) ?? 0,
      completionRate: num(tasks.completionRate),
      byDay: byDayRaw.map((x) => {
        const rec = isRecord(x) ? x : {};
        return {
          date: typeof rec.date === 'string' ? rec.date : '',
          created: num(rec.created) ?? 0,
          completed: num(rec.completed) ?? 0,
        };
      }),
    },
    journalDays: num(r.journalDays) ?? 0,
    habits: { done: num(habits.done) ?? 0, skipped: num(habits.skipped) ?? 0 },
    learningMinutes: num(r.learningMinutes) ?? 0,
    expenses: expensesRaw.map((x) => {
      const rec = isRecord(x) ? x : {};
      return {
        currency: typeof rec.currency === 'string' ? rec.currency : 'PHP',
        incomeMinor: num(rec.incomeMinor) ?? 0,
        expenseMinor: num(rec.expenseMinor) ?? 0,
      };
    }),
  };
}

export interface ActivityEntry {
  id: string;
  action: string;
  itemId: string;
  itemType: string;
  title: string;
  at: string | null;
  deleted: boolean;
  parentId: string | null;
}

export function normalizeActivity(raw: unknown): { items: ActivityEntry[]; nextCursor: string | null } {
  const r = isRecord(raw) ? raw : {};
  const arr = Array.isArray(raw) ? raw : Array.isArray(r.items) ? r.items : Array.isArray(r.entries) ? r.entries : [];
  return {
    items: arr.map((x) => {
      const rec = isRecord(x) ? x : {};
      return {
        id: String(rec.id ?? ''),
        action: typeof rec.action === 'string' ? rec.action : '',
        itemId: String(rec.itemId ?? ''),
        itemType: typeof rec.itemType === 'string' ? rec.itemType : '',
        title: typeof rec.title === 'string' ? rec.title : '',
        at: typeof rec.at === 'string' && rec.at !== '' ? rec.at : null,
        deleted: rec.deleted === true,
        parentId: typeof rec.parentId === 'string' && rec.parentId !== '' ? rec.parentId : null,
      };
    }),
    nextCursor: typeof r.nextCursor === 'string' ? r.nextCursor : null,
  };
}

export interface ImportResult {
  imported: number;
  skipped: number;
  errors: string[];
}

export function normalizeImportResult(raw: unknown): ImportResult {
  const r = isRecord(raw) ? raw : {};
  return {
    imported: num(r.imported) ?? 0,
    skipped: num(r.skipped) ?? 0,
    errors: Array.isArray(r.errors) ? r.errors.filter((e): e is string => typeof e === 'string') : [],
  };
}

export function normalizeSearch(raw: unknown): { results: SearchResult[]; nextCursor: string | null } {
  const r = isRecord(raw) ? raw : {};
  const arr = Array.isArray(raw) ? raw : Array.isArray(r.results) ? r.results : Array.isArray(r.items) ? r.items : [];
  return {
    results: arr.map((x) => {
      const rec = isRecord(x) ? x : {};
      const itemRaw = rec.item ?? rec;
      return {
        item: normalizeItem(itemRaw),
        excerpt: typeof rec.excerpt === 'string' ? rec.excerpt : '',
        rank: num(rec.rank) ?? 0,
      };
    }),
    nextCursor: typeof r.nextCursor === 'string' ? r.nextCursor : null,
  };
}

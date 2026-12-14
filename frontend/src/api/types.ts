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

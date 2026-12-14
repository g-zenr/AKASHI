import {
  ApiError,
  isRecord,
  normalizeDashboard,
  normalizeItem,
  normalizeLink,
  normalizeLinks,
  normalizeList,
  normalizeMe,
  normalizeRevision,
  normalizeSearch,
  normalizeWorkspace,
  type AppConfig,
  type Collection,
  type Dashboard,
  type Item,
  type ItemInput,
  type Link,
  type LinksResult,
  type ListParams,
  type Me,
  type Revision,
  type SearchResult,
  type Workspace,
} from './types';

export function newMutationId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `mut-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type TokenGetter = () => Promise<string | null>;

/** Single-object responses may be the object itself or wrapped under item/result/data/workspace/link. */
function unwrap(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  if (typeof raw.id === 'string') return raw;
  for (const key of ['item', 'result', 'data', 'workspace', 'link']) {
    const v = raw[key];
    if (isRecord(v) && typeof v.id === 'string') return v;
  }
  return raw;
}

class ApiClient {
  private tokenGetter: TokenGetter = async () => null;

  setTokenGetter(fn: TokenGetter): void {
    this.tokenGetter = fn;
  }

  private async parseError(res: Response): Promise<ApiError> {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const err = isRecord(body) && isRecord(body.error) ? body.error : null;
    const code = err && typeof err.code === 'string' ? err.code : `http_${res.status}`;
    const message =
      err && typeof err.message === 'string'
        ? err.message
        : res.status === 401
          ? 'Your session has expired. Sign in again.'
          : `Request failed (${res.status}).`;
    const requestId = err && typeof err.requestId === 'string' ? err.requestId : null;
    const fields =
      err && isRecord(err.fields)
        ? (Object.fromEntries(
            Object.entries(err.fields).map(([k, v]) => [k, typeof v === 'string' ? v : String(v)]),
          ) as Record<string, string>)
        : null;
    let currentItem: Item | null = null;
    const candidates: unknown[] = [
      err?.current,
      err?.currentItem,
      err?.item,
      isRecord(body) ? body.current : null,
      isRecord(body) ? body.item : null,
    ];
    for (const c of candidates) {
      if (isRecord(c) && typeof c.id === 'string') {
        currentItem = normalizeItem(c);
        break;
      }
    }
    return new ApiError({ status: res.status, code, message, requestId, fields, currentItem });
  }

  private async request<T>(
    path: string,
    opts: {
      method?: string;
      body?: unknown;
      authenticated?: boolean;
      mutationId?: string;
      parse: (raw: unknown) => T;
    },
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.authenticated !== false) {
      const token = await this.tokenGetter().catch(() => null);
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    if (opts.mutationId) headers['Idempotency-Key'] = opts.mutationId;
    let res: Response;
    try {
      res = await fetch(path, {
        method: opts.method ?? 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
    } catch {
      throw new ApiError({ status: 0, code: 'network', message: 'Could not reach the server. Check your connection.' });
    }
    if (!res.ok) throw await this.parseError(res);
    if (res.status === 204) return opts.parse(null);
    const raw: unknown = await res.json().catch(() => null);
    return opts.parse(raw);
  }

  private wsPath(ws: string, suffix = ''): string {
    return `/api/v1/workspaces/${encodeURIComponent(ws)}${suffix}`;
  }

  private collPath(ws: string, collection: Collection, suffix = ''): string {
    return this.wsPath(ws, `/${collection}${suffix}`);
  }

  async getConfig(): Promise<AppConfig> {
    return this.request('/api/v1/config', {
      authenticated: false,
      parse: (raw) => {
        const r = isRecord(raw) ? raw : {};
        return {
          authUrl: typeof r.authUrl === 'string' ? r.authUrl : '',
          anonKey: typeof r.anonKey === 'string' ? r.anonKey : '',
          appName: typeof r.appName === 'string' ? r.appName : 'Akashi',
        };
      },
    });
  }

  async getMe(): Promise<Me> {
    return this.request('/api/v1/me', { parse: normalizeMe });
  }

  async patchMe(patch: Record<string, unknown>): Promise<Me> {
    return this.request('/api/v1/me', {
      method: 'PATCH',
      body: patch,
      mutationId: newMutationId(),
      parse: normalizeMe,
    });
  }

  async listWorkspaces(): Promise<Workspace[]> {
    return this.request('/api/v1/workspaces', {
      parse: (raw) => {
        const arr = Array.isArray(raw)
          ? raw
          : isRecord(raw) && Array.isArray(raw.workspaces)
            ? raw.workspaces
            : isRecord(raw) && Array.isArray(raw.items)
              ? raw.items
              : [];
        return arr.map(normalizeWorkspace);
      },
    });
  }

  async createWorkspace(input: { name: string; kind: string; timezone: string; currency: string }): Promise<Workspace> {
    return this.request('/api/v1/workspaces', {
      method: 'POST',
      body: input,
      mutationId: newMutationId(),
      parse: (raw) => normalizeWorkspace(unwrap(raw)),
    });
  }

  async patchWorkspace(ws: string, patch: Record<string, unknown>): Promise<Workspace> {
    return this.request(this.wsPath(ws), {
      method: 'PATCH',
      body: patch,
      mutationId: newMutationId(),
      parse: (raw) => normalizeWorkspace(unwrap(raw)),
    });
  }

  async listItems(
    ws: string,
    collection: Collection,
    params: ListParams = {},
  ): Promise<{ items: Item[]; nextCursor: string | null }> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue;
      qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(this.collPath(ws, collection, suffix), { parse: normalizeList });
  }

  async getItem(ws: string, collection: Collection, id: string): Promise<Item> {
    return this.request(this.collPath(ws, collection, `/${encodeURIComponent(id)}`), {
      parse: (raw) => normalizeItem(unwrap(raw)),
    });
  }

  async createItem(ws: string, collection: Collection, input: ItemInput, mutationId = newMutationId()): Promise<Item> {
    return this.request(this.collPath(ws, collection), {
      method: 'POST',
      body: input,
      mutationId,
      parse: (raw) => normalizeItem(unwrap(raw)),
    });
  }

  async patchItem(
    ws: string,
    collection: Collection,
    id: string,
    patch: ItemInput & { version: number },
    mutationId = newMutationId(),
  ): Promise<Item> {
    return this.request(this.collPath(ws, collection, `/${encodeURIComponent(id)}`), {
      method: 'PATCH',
      body: patch,
      mutationId,
      parse: (raw) => normalizeItem(unwrap(raw)),
    });
  }

  async deleteItem(ws: string, collection: Collection, id: string, version: number): Promise<Item> {
    return this.request(this.collPath(ws, collection, `/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      body: { version },
      mutationId: newMutationId(),
      parse: (raw) => {
        const u = unwrap(raw);
        return isRecord(u) && typeof u.id === 'string' ? normalizeItem(u) : normalizeItem({ id, version: version + 1 });
      },
    });
  }

  async restoreItem(ws: string, collection: Collection, id: string, version: number): Promise<Item> {
    return this.request(this.collPath(ws, collection, `/${encodeURIComponent(id)}/restore`), {
      method: 'POST',
      body: { version },
      mutationId: newMutationId(),
      parse: (raw) => normalizeItem(unwrap(raw)),
    });
  }

  async purgeItem(ws: string, collection: Collection, id: string, version: number): Promise<void> {
    await this.request(this.collPath(ws, collection, `/${encodeURIComponent(id)}/purge`), {
      method: 'POST',
      body: { version },
      mutationId: newMutationId(),
      parse: () => undefined,
    });
  }

  async completeTask(ws: string, id: string, version: number): Promise<Item> {
    return this.request(this.collPath(ws, 'tasks', `/${encodeURIComponent(id)}/complete`), {
      method: 'POST',
      body: { version },
      mutationId: newMutationId(),
      parse: (raw) => normalizeItem(unwrap(raw)),
    });
  }

  async reopenTask(ws: string, id: string, version: number): Promise<Item> {
    return this.request(this.collPath(ws, 'tasks', `/${encodeURIComponent(id)}/reopen`), {
      method: 'POST',
      body: { version },
      mutationId: newMutationId(),
      parse: (raw) => normalizeItem(unwrap(raw)),
    });
  }

  async convertInbox(ws: string, id: string, type: string): Promise<Item> {
    return this.request(this.collPath(ws, 'inbox', `/${encodeURIComponent(id)}/convert`), {
      method: 'POST',
      body: { type },
      mutationId: newMutationId(),
      parse: (raw) => normalizeItem(unwrap(raw)),
    });
  }

  async listRevisions(ws: string, noteId: string): Promise<Revision[]> {
    return this.request(this.collPath(ws, 'notes', `/${encodeURIComponent(noteId)}/revisions`), {
      parse: (raw) => {
        const arr = Array.isArray(raw)
          ? raw
          : isRecord(raw) && Array.isArray(raw.revisions)
            ? raw.revisions
            : isRecord(raw) && Array.isArray(raw.items)
              ? raw.items
              : [];
        return arr.map(normalizeRevision);
      },
    });
  }

  async restoreRevision(ws: string, noteId: string, revisionId: string): Promise<Item> {
    return this.request(
      this.collPath(ws, 'notes', `/${encodeURIComponent(noteId)}/revisions/${encodeURIComponent(revisionId)}/restore`),
      { method: 'POST', body: {}, mutationId: newMutationId(), parse: (raw) => normalizeItem(unwrap(raw)) },
    );
  }

  async listLinks(ws: string, itemId: string): Promise<LinksResult> {
    return this.request(this.wsPath(ws, `/items/${encodeURIComponent(itemId)}/links`), {
      parse: (raw) => normalizeLinks(raw, itemId),
    });
  }

  async createLink(
    ws: string,
    input: { sourceId: string; targetId: string; relation: string; label?: string | null },
  ): Promise<Link> {
    return this.request(this.wsPath(ws, '/links'), {
      method: 'POST',
      body: input,
      mutationId: newMutationId(),
      parse: (raw) => normalizeLink(unwrap(raw)),
    });
  }

  async deleteLink(ws: string, linkId: string): Promise<void> {
    await this.request(this.wsPath(ws, `/links/${encodeURIComponent(linkId)}`), {
      method: 'DELETE',
      mutationId: newMutationId(),
      parse: () => undefined,
    });
  }

  async listTags(ws: string): Promise<string[]> {
    return this.request(this.wsPath(ws, '/tags'), {
      parse: (raw) => {
        const arr = Array.isArray(raw)
          ? raw
          : isRecord(raw) && Array.isArray(raw.tags)
            ? raw.tags
            : isRecord(raw) && Array.isArray(raw.items)
              ? raw.items
              : [];
        return arr
          .map((t) => (typeof t === 'string' ? t : isRecord(t) && typeof t.name === 'string' ? t.name : ''))
          .filter(Boolean);
      },
    });
  }

  async search(
    ws: string,
    params: { q: string; type?: string; tag?: string; cursor?: string },
  ): Promise<{ results: SearchResult[]; nextCursor: string | null }> {
    const qs = new URLSearchParams({ q: params.q });
    if (params.type) qs.set('type', params.type);
    if (params.tag) qs.set('tag', params.tag);
    if (params.cursor) qs.set('cursor', params.cursor);
    return this.request(this.wsPath(ws, `/search?${qs.toString()}`), { parse: normalizeSearch });
  }

  async dashboard(ws: string): Promise<Dashboard> {
    return this.request(this.wsPath(ws, '/dashboard'), { parse: normalizeDashboard });
  }
}

export const api = new ApiClient();

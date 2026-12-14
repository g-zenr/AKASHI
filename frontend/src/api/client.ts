import {
  ApiError,
  isRecord,
  normalizeActivity,
  normalizeAnalytics,
  normalizeCalendar,
  normalizeDashboard,
  normalizeGraph,
  normalizeHabitLogs,
  normalizeImportResult,
  normalizeItem,
  normalizeLink,
  normalizeLinks,
  normalizeList,
  normalizeMe,
  normalizeRevision,
  normalizeSearch,
  normalizeWorkspace,
  type ActivityEntry,
  type AnalyticsData,
  type AppConfig,
  type CalendarEntry,
  type Collection,
  type Dashboard,
  type GraphData,
  type HabitLogsData,
  type ImportResult,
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

  async syncMutations(
    ws: string,
    mutations: import('../offline/types').Mutation[],
  ): Promise<{ results: import('../offline/types').SyncResult[] }> {
    return this.request(this.wsPath(ws, '/sync/mutations'), {
      method: 'POST',
      body: { mutations },
      mutationId: newMutationId(),
      parse: (raw) => {
        const r = isRecord(raw) ? raw : {};
        const arr = Array.isArray(r.results) ? r.results : [];
        return {
          results: arr.map((x) => {
            const rec = isRecord(x) ? x : {};
            const err = isRecord(rec.error) ? rec.error : null;
            return {
              mutationId: typeof rec.mutationId === 'string' ? rec.mutationId : '',
              status: rec.status === 'replayed' ? ('replayed' as const) : rec.status === 'applied' ? ('applied' as const) : ('error' as const),
              item: isRecord(rec.item) && typeof rec.item.id === 'string' ? normalizeItem(rec.item) : undefined,
              error: err
                ? {
                    code: typeof err.code === 'string' ? err.code : 'error',
                    message: typeof err.message === 'string' ? err.message : 'Sync rejected this change.',
                    fields: isRecord(err.fields)
                      ? Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k, String(v)]))
                      : undefined,
                  }
                : undefined,
            };
          }),
        };
      },
    });
  }

  async syncChanges(
    ws: string,
    since: number,
    limit = 100,
  ): Promise<{ changes: import('../offline/types').SyncChange[]; nextSince: number }> {
    const suffix = `?since=${encodeURIComponent(String(since))}&limit=${encodeURIComponent(String(limit))}`;
    return this.request(this.wsPath(ws, `/sync/changes${suffix}`), {
      parse: (raw) => {
        const r = isRecord(raw) ? raw : {};
        const arr = Array.isArray(raw) ? raw : Array.isArray(r.changes) ? r.changes : [];
        const changes = arr
          .map((x) => {
            const rec = isRecord(x) ? x : {};
            const itemRaw = isRecord(rec.item) ? rec.item : rec;
            return {
              changeSeq: typeof rec.changeSeq === 'number' ? rec.changeSeq : 0,
              item: normalizeItem(itemRaw),
            };
          })
          .filter((c) => c.item.id !== '');
        const nextSince =
          typeof r.nextSince === 'number' ? r.nextSince : changes.length ? changes[changes.length - 1].changeSeq : since;
        return { changes, nextSince };
      },
    });
  }

  async convertInbox(ws: string, id: string, type: string, version?: number): Promise<Item> {
    return this.request(this.collPath(ws, 'inbox', `/${encodeURIComponent(id)}/convert`), {
      method: 'POST',
      body: { type, version },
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

  private async rawFetch(
    path: string,
    opts: { method?: string; body?: BodyInit; contentType?: string; mutationId?: string } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (opts.contentType) headers['Content-Type'] = opts.contentType;
    const token = await this.tokenGetter().catch(() => null);
    if (token) headers.Authorization = `Bearer ${token}`;
    if (opts.mutationId) headers['Idempotency-Key'] = opts.mutationId;
    try {
      return await fetch(path, { method: opts.method ?? 'GET', headers, body: opts.body });
    } catch {
      throw new ApiError({ status: 0, code: 'network', message: 'Could not reach the server. Check your connection.' });
    }
  }

  private async rawOk(
    path: string,
    opts: { method?: string; body?: BodyInit; contentType?: string; mutationId?: string } = {},
  ): Promise<Response> {
    const res = await this.rawFetch(path, opts);
    if (!res.ok) throw await this.parseError(res);
    return res;
  }

  async getGraph(
    ws: string,
    params: { root?: string; depth?: number; type?: string; relation?: string } = {},
  ): Promise<GraphData> {
    const qs = new URLSearchParams();
    if (params.root) qs.set('root', params.root);
    if (params.depth !== undefined) qs.set('depth', String(params.depth));
    if (params.type) qs.set('type', params.type);
    if (params.relation) qs.set('relation', params.relation);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(this.wsPath(ws, `/graph${suffix}`), { parse: normalizeGraph });
  }

  async getCalendar(ws: string, from: string, to: string): Promise<CalendarEntry[]> {
    const qs = new URLSearchParams({ from, to });
    return this.request(this.wsPath(ws, `/calendar?${qs.toString()}`), { parse: normalizeCalendar });
  }

  async getAnalytics(ws: string, from: string, to: string): Promise<AnalyticsData> {
    const qs = new URLSearchParams({ from, to });
    return this.request(this.wsPath(ws, `/analytics?${qs.toString()}`), { parse: normalizeAnalytics });
  }

  async getActivity(
    ws: string,
    params: { type?: string; from?: string; to?: string; cursor?: string } = {},
  ): Promise<{ items: ActivityEntry[]; nextCursor: string | null }> {
    const qs = new URLSearchParams();
    if (params.type) qs.set('type', params.type);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.cursor) qs.set('cursor', params.cursor);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(this.wsPath(ws, `/activity${suffix}`), { parse: normalizeActivity });
  }

  async getHabitLogs(ws: string, habitId: string, from: string, to: string): Promise<HabitLogsData> {
    const qs = new URLSearchParams({ from, to });
    return this.request(
      this.collPath(ws, 'habits', `/${encodeURIComponent(habitId)}/logs?${qs.toString()}`),
      { parse: normalizeHabitLogs },
    );
  }

  async putHabitLog(ws: string, habitId: string, date: string, state: 'done' | 'skip'): Promise<HabitLogsData> {
    return this.request(
      this.collPath(ws, 'habits', `/${encodeURIComponent(habitId)}/logs/${encodeURIComponent(date)}`),
      { method: 'PUT', body: { state }, mutationId: newMutationId(), parse: normalizeHabitLogs },
    );
  }

  async deleteHabitLog(ws: string, habitId: string, date: string): Promise<HabitLogsData> {
    return this.request(
      this.collPath(ws, 'habits', `/${encodeURIComponent(habitId)}/logs/${encodeURIComponent(date)}`),
      { method: 'DELETE', mutationId: newMutationId(), parse: normalizeHabitLogs },
    );
  }

  async uploadDocument(
    ws: string,
    file: File,
    opts: { title?: string; projectId?: string } = {},
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<Item> {
    const token = await this.tokenGetter().catch(() => null);
    const form = new FormData();
    form.append('file', file);
    if (opts.title?.trim()) form.append('title', opts.title.trim());
    if (opts.projectId) form.append('projectId', opts.projectId);
    const path = this.collPath(ws, 'documents');
    return new Promise<Item>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', path);
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Idempotency-Key', newMutationId());
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress?.(e.loaded, e.total);
        else onProgress?.(e.loaded, file.size);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          let raw: unknown = null;
          try {
            raw = JSON.parse(xhr.responseText) as unknown;
          } catch {
            raw = null;
          }
          resolve(normalizeItem(unwrap(raw)));
          return;
        }
        // Rebuild the standard API error from the response body.
        let body: unknown = null;
        try {
          body = JSON.parse(xhr.responseText) as unknown;
        } catch {
          body = null;
        }
        const err = isRecord(body) && isRecord(body.error) ? body.error : null;
        reject(
          new ApiError({
            status: xhr.status,
            code: err && typeof err.code === 'string' ? err.code : `http_${xhr.status}`,
            message:
              err && typeof err.message === 'string'
                ? err.message
                : xhr.status === 413
                  ? 'That file is too large (25 MiB maximum).'
                  : 'Upload failed.',
          }),
        );
      };
      xhr.onerror = () =>
        reject(new ApiError({ status: 0, code: 'network', message: 'Could not reach the server. Check your connection.' }));
      xhr.send(form);
    });
  }

  async downloadDocumentBlob(ws: string, id: string): Promise<Blob> {
    const res = await this.rawOk(this.collPath(ws, 'documents', `/${encodeURIComponent(id)}/download`));
    return res.blob();
  }

  async exportExpensesCsv(
    ws: string,
    params: { kind?: string; category?: string; currency?: string; from?: string; to?: string } = {},
  ): Promise<string> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await this.rawOk(this.collPath(ws, 'expenses', `/export.csv${suffix}`));
    return res.text();
  }

  async exportWorkspace(ws: string): Promise<Blob> {
    const res = await this.rawOk(this.wsPath(ws, '/exports'), {
      method: 'POST',
      body: JSON.stringify({}),
      contentType: 'application/json',
      mutationId: newMutationId(),
    });
    return res.blob();
  }

  async importWorkspace(ws: string, file: File): Promise<ImportResult> {
    const form = new FormData();
    form.append('file', file);
    const res = await this.rawOk(this.wsPath(ws, '/imports'), {
      method: 'POST',
      body: form,
      mutationId: newMutationId(),
    });
    const raw: unknown = await res.json().catch(() => null);
    return normalizeImportResult(raw);
  }
}

export const api = new ApiClient();

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { cacheItems, getCachedItems, type CachedFilter } from '../offline/engine';
import { getOfflineDb } from '../offline/db';
import { isOfflineEnabled } from '../offline/settings';
import { api } from './client';
import { ApiError, type Collection, type Item, type ListParams } from './types';

export const qk = {
  config: ['config'] as const,
  me: ['me'] as const,
  workspaces: ['workspaces'] as const,
  dashboard: (ws: string) => ['dashboard', ws] as const,
  items: (ws: string, collection: string, params: ListParams = {}) =>
    ['items', ws, collection, params] as const,
  tags: (ws: string) => ['tags', ws] as const,
  links: (ws: string, itemId: string) => ['links', ws, itemId] as const,
  revisions: (ws: string, itemId: string) => ['revisions', ws, itemId] as const,
  search: (ws: string, q: string, type: string, tag: string) => ['search', ws, q, type, tag] as const,
  graph: (ws: string, root: string, depth: number, type: string, relation: string) =>
    ['graph', ws, root, depth, type, relation] as const,
  calendar: (ws: string, from: string, to: string) => ['calendar', ws, from, to] as const,
  analytics: (ws: string, from: string, to: string) => ['analytics', ws, from, to] as const,
  activity: (ws: string, type: string, from: string, to: string, cursor: string) =>
    ['activity', ws, type, from, to, cursor] as const,
  habitLogs: (ws: string, habitId: string, from: string, to: string) =>
    ['habitLogs', ws, habitId, from, to] as const,
};

function cachedFilter(collection: Collection, params: ListParams): CachedFilter {
  return {
    type: collection === 'tasks' ? 'task' : collection === 'notes' ? 'note' : undefined,
    q: params.q,
    status: params.status,
    projectId: params.projectId,
    parentId: params.parentId,
    tag: params.tag,
    pinned: params.pinned === true || params.pinned === 'true',
  };
}

export function useItems(wsId: string | null, collection: Collection, params: ListParams = {}) {
  const key = JSON.stringify(params);
  const stableParams = JSON.parse(key) as ListParams;
  return useQuery({
    queryKey: qk.items(wsId ?? '', collection, stableParams),
    queryFn: async () => {
      const ws = wsId as string;
      const offlineEnabled = isOfflineEnabled(ws) && (collection === 'tasks' || collection === 'notes');
      const filter = cachedFilter(collection, stableParams);
      if (
        offlineEnabled &&
        stableParams.trash !== true &&
        stableParams.trash !== 'true' &&
        typeof navigator !== 'undefined' &&
        !navigator.onLine
      ) {
        const items = await getCachedItems(getOfflineDb(), ws, filter);
        return { items, nextCursor: null };
      }
      try {
        const result = await api.listItems(ws, collection, stableParams);
        if (offlineEnabled && stableParams.trash !== true && stableParams.trash !== 'true') {
          try {
            await cacheItems(getOfflineDb(), ws, result.items);
          } catch {
            /* cache is best-effort on reads */
          }
        }
        return result;
      } catch (e) {
        const networkDown =
          (e instanceof ApiError && e.status === 0) ||
          (typeof navigator !== 'undefined' && !navigator.onLine);
        if (offlineEnabled && networkDown && stableParams.trash !== true && stableParams.trash !== 'true') {
          const items = await getCachedItems(getOfflineDb(), ws, filter);
          return { items, nextCursor: null };
        }
        throw e;
      }
    },
    enabled: Boolean(wsId),
  });
}

export function useGraph(
  wsId: string | null,
  params: { root?: string; depth?: number; type?: string; relation?: string },
) {
  return useQuery({
    queryKey: qk.graph(wsId ?? '', params.root ?? '', params.depth ?? 1, params.type ?? '', params.relation ?? ''),
    queryFn: () => api.getGraph(wsId as string, params),
    enabled: Boolean(wsId),
  });
}

export function useCalendar(wsId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: qk.calendar(wsId ?? '', from, to),
    queryFn: () => api.getCalendar(wsId as string, from, to),
    enabled: Boolean(wsId && from && to),
  });
}

export function useAnalytics(wsId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: qk.analytics(wsId ?? '', from, to),
    queryFn: () => api.getAnalytics(wsId as string, from, to),
    enabled: Boolean(wsId && from && to),
  });
}

export function useActivity(
  wsId: string | null,
  params: { type?: string; from?: string; to?: string; cursor?: string },
) {
  return useQuery({
    queryKey: qk.activity(wsId ?? '', params.type ?? '', params.from ?? '', params.to ?? '', params.cursor ?? ''),
    queryFn: () => api.getActivity(wsId as string, params),
    enabled: Boolean(wsId),
  });
}

export function useHabitLogs(wsId: string | null, habitId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: qk.habitLogs(wsId ?? '', habitId ?? '', from, to),
    queryFn: () => api.getHabitLogs(wsId as string, habitId as string, from, to),
    enabled: Boolean(wsId && habitId && from && to),
  });
}

export function useDashboard(wsId: string | null) {
  return useQuery({
    queryKey: qk.dashboard(wsId ?? ''),
    queryFn: () => api.dashboard(wsId as string),
    enabled: Boolean(wsId),
    staleTime: 30_000,
  });
}

/** Replace one item in every cached list for its collection so screens stay in sync. */
export function useUpdateCachedItem() {
  const qc = useQueryClient();
  return useCallback(
    (wsId: string, collection: string, updated: Item) => {
      qc.setQueriesData<{ items: Item[]; nextCursor: string | null }>(
        { queryKey: ['items', wsId, collection] },
        (old) => {
          if (!old) return old;
          const exists = old.items.some((i) => i.id === updated.id);
          return {
            ...old,
            items: exists
              ? old.items.map((i) => (i.id === updated.id ? updated : i))
              : [updated, ...old.items],
          };
        },
      );
    },
    [qc],
  );
}

export function useInvalidateItems() {
  const qc = useQueryClient();
  return useCallback(
    (wsId: string, collection?: string) => {
      if (collection) {
        void qc.invalidateQueries({ queryKey: ['items', wsId, collection] });
      } else {
        void qc.invalidateQueries({ queryKey: ['items', wsId] });
      }
      void qc.invalidateQueries({ queryKey: ['dashboard', wsId] });
    },
    [qc],
  );
}

export function useSimpleMutation<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  onSuccess?: (result: TResult, vars: TVars) => void,
) {
  return useMutation({ mutationFn: fn, onSuccess });
}

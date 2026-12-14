import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from './client';
import type { Collection, Item, ListParams } from './types';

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
};

export function useItems(wsId: string | null, collection: Collection, params: ListParams = {}) {
  const key = JSON.stringify(params);
  const stableParams = JSON.parse(key) as ListParams;
  return useQuery({
    queryKey: qk.items(wsId ?? '', collection, stableParams),
    queryFn: () => api.listItems(wsId as string, collection, stableParams),
    enabled: Boolean(wsId),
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

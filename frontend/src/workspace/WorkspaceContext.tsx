import { useQuery } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { api } from '../api/client';
import { qk } from '../api/hooks';
import type { Workspace } from '../api/types';
import { useAuth } from '../auth/AuthContext';

interface WsCtx {
  workspaces: Workspace[];
  workspace: Workspace | null;
  workspaceId: string | null;
  setWorkspaceId: (id: string) => void;
  isLoading: boolean;
  error: Error | null;
}

export const WorkspaceContext = createContext<WsCtx>({
  workspaces: [],
  workspace: null,
  workspaceId: null,
  setWorkspaceId: () => undefined,
  isLoading: false,
  error: null,
});
export const useWorkspace = () => useContext(WorkspaceContext);

const KEY = 'akashi-workspace-id';

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const enabled = Boolean(session);
  const wsQuery = useQuery({
    queryKey: qk.workspaces,
    queryFn: () => api.listWorkspaces(),
    enabled,
  });
  const meQuery = useQuery({ queryKey: qk.me, queryFn: () => api.getMe(), enabled, retry: false });
  const [picked, setPicked] = useState<string | null>(() => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  });

  const workspaces = useMemo(() => wsQuery.data ?? [], [wsQuery.data]);

  // Effective selection is derived, never synced through effects:
  // explicit pick (if still valid) → account default → first workspace.
  const preferred = meQuery.data?.defaultWorkspaceId ?? null;
  const workspace = useMemo(() => {
    if (!enabled || workspaces.length === 0) return null;
    if (picked) {
      const hit = workspaces.find((w) => w.id === picked);
      if (hit) return hit;
    }
    if (preferred) {
      const hit = workspaces.find((w) => w.id === preferred);
      if (hit) return hit;
    }
    return workspaces[0];
  }, [enabled, workspaces, picked, preferred]);

  const setWorkspaceId = useCallback((id: string) => {
    setPicked(id);
    try {
      localStorage.setItem(KEY, id);
    } catch {
      /* ignore */
    }
  }, []);

  return (
    <WorkspaceContext.Provider
      value={{
        workspaces: enabled ? workspaces : [],
        workspace,
        workspaceId: workspace?.id ?? null,
        setWorkspaceId,
        isLoading: enabled && wsQuery.isLoading,
        error: wsQuery.error instanceof Error ? wsQuery.error : null,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

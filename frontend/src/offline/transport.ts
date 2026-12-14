import type { SyncTransport } from './types';
import { api } from '../api/client';

export const syncTransport: SyncTransport = {
  pushMutations: (workspaceId, mutations) => api.syncMutations(workspaceId, mutations),
  pullChanges: (workspaceId, since, limit) => api.syncChanges(workspaceId, since, limit),
};

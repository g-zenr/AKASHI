import type { Item, ItemInput } from '../api/types';

export type MutationOp = 'create' | 'update' | 'delete' | 'restore' | 'complete' | 'reopen';

/** Contract shape from docs/architecture.md; mirrors backend store.Mutation. */
export interface Mutation {
  mutationId: string;
  op: MutationOp;
  type: string;
  id?: string;
  baseVersion?: number;
  patch?: ItemInput;
  targetType?: string;
}

export interface SyncResultError {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

export interface SyncResult {
  mutationId: string;
  status: 'applied' | 'replayed' | 'error';
  item?: Item;
  error?: SyncResultError;
}

export interface SyncChange {
  changeSeq: number;
  item: Item;
}

export interface SyncTransport {
  pushMutations(workspaceId: string, mutations: Mutation[]): Promise<{ results: SyncResult[] }>;
  pullChanges(
    workspaceId: string,
    since: number,
    limit?: number,
  ): Promise<{ changes: SyncChange[]; nextSince: number }>;
}

export type QueuedStatus = 'pending' | 'failed';

export interface QueuedMutation {
  seq?: number;
  mutationId: string;
  workspaceId: string;
  mutation: Mutation;
  /** Item content before this mutation (null for create). Kept for conflict merge. */
  baseItem: Item | null;
  /** Optimistic local item after this mutation. Kept so conflicts preserve both versions. */
  localItem: Item | null;
  queuedAt: string;
  attempts: number;
  status: QueuedStatus;
  lastError: string | null;
}

export interface ConflictRecord {
  key: string;
  workspaceId: string;
  id: string;
  mutationId: string;
  op: MutationOp;
  type: string;
  baseItem: Item | null;
  localItem: Item | null;
  serverItem: Item;
  patch?: ItemInput;
  createdAt: string;
}

export interface CachedItemRecord {
  key: string;
  workspaceId: string;
  id: string;
  type: string;
  item: Item;
}

export interface SyncSummary {
  pushed: number;
  replayed: number;
  conflicts: number;
  failed: number;
  pending: number;
  pulled: number;
  cursor: number;
  /** True when the server rejected access (403); caller should clear local data for the workspace. */
  revoked: boolean;
  /** True when the run stopped early (network/auth) with entries still queued. */
  aborted: boolean;
}

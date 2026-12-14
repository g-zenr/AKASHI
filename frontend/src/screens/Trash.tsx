import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api } from '../api/client';
import { useInvalidateItems, useItems } from '../api/hooks';
import type { Collection, Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { btnGhost, cardCls } from '../components/ui';
import { errorMessage, formatDateTime } from '../lib/format';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { typeRegistry } from '../views/registry';

interface TrashEntry {
  item: Item;
  collection: Collection;
  typeLabel: string;
}

export default function Trash() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const invalidate = useInvalidateItems();
  const [message, setMessage] = useState<string | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<TrashEntry | null>(null);

  const tasksQ = useItems(workspaceId, 'tasks', { trash: true, limit: 100 });
  const notesQ = useItems(workspaceId, 'notes', { trash: true, limit: 100 });
  const projectsQ = useItems(workspaceId, 'projects', { trash: true, limit: 100 });
  const inboxQ = useItems(workspaceId, 'inbox', { trash: true, limit: 100 });
  const queries = [tasksQ, notesQ, projectsQ, inboxQ];
  const collections: Collection[] = ['tasks', 'notes', 'projects', 'inbox'];
  const labels = [
    typeRegistry.task.singular,
    typeRegistry.note.singular,
    typeRegistry.project.singular,
    typeRegistry.inbox.singular,
  ];

  const taskItems = tasksQ.data?.items;
  const noteItems = notesQ.data?.items;
  const projectItems = projectsQ.data?.items;
  const inboxItems = inboxQ.data?.items;

  const entries = useMemo<TrashEntry[]>(() => {
    const sources: { items: Item[] | undefined; collection: Collection; label: string }[] = [
      { items: taskItems, collection: collections[0], label: labels[0] },
      { items: noteItems, collection: collections[1], label: labels[1] },
      { items: projectItems, collection: collections[2], label: labels[2] },
      { items: inboxItems, collection: collections[3], label: labels[3] },
    ];
    const list: TrashEntry[] = [];
    for (const s of sources) {
      for (const item of s.items ?? []) list.push({ item, collection: s.collection, typeLabel: s.label });
    }
    list.sort((a, b) => String(b.item.deletedAt ?? '').localeCompare(String(a.item.deletedAt ?? '')));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskItems, noteItems, projectItems, inboxItems]);

  const anyLoading = queries.some((q) => q.isLoading);
  const anyError = queries.find((q) => q.isError);

  const restoreMut = useMutation({
    mutationFn: (entry: TrashEntry) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, entry.collection, entry.item.id, entry.item.version);
    },
    onSuccess: (_r, entry) => {
      setMessage(`Restored “${entry.item.title || 'item'}”.`);
      if (workspaceId) invalidate(workspaceId);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const purgeMut = useMutation({
    mutationFn: (entry: TrashEntry) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.purgeItem(workspaceId, entry.collection, entry.item.id, entry.item.version);
    },
    onSuccess: (_r, entry) => {
      setPurgeTarget(null);
      setMessage(`Permanently deleted “${entry.item.title || 'item'}”.`);
      if (workspaceId) invalidate(workspaceId);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !anyLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader title="Trash" description="Deleted tasks, notes, projects, and inbox items. Restore them, or permanently delete to purge." />
      {message ? (
        <p role="status" className="mb-4 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {message}
        </p>
      ) : null}
      {anyLoading ? (
        <LoadingState label="Loading trash" />
      ) : anyError ? (
        <ErrorState message={errorMessage(anyError.error)} onRetry={() => void anyError.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState title="Trash is empty" message="Deleted items land here first so you can restore them. Nothing to clean up." />
      ) : (
        <ul className="space-y-2">
          {entries.map((entry) => (
            <li key={`${entry.collection}-${entry.item.id}`} className={`${cardCls} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
              <div className="min-w-0">
                <p className="truncate font-medium text-zinc-900 dark:text-zinc-50">
                  {entry.item.title || '(untitled)'}{' '}
                  <span className="text-xs font-normal text-zinc-500">· {entry.typeLabel}</span>
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">Deleted {formatDateTime(entry.item.deletedAt, tz)}</p>
              </div>
              <div className="flex gap-2">
                <button type="button" className={btnGhost} disabled={restoreMut.isPending} onClick={() => restoreMut.mutate(entry)}>
                  Restore
                </button>
                <button type="button" className={btnGhost} onClick={() => setPurgeTarget(entry)}>
                  Delete permanently
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(purgeTarget)}
        title="Delete permanently?"
        message={`“${purgeTarget?.item.title ?? ''}” will be permanently deleted. This cannot be undone.`}
        confirmLabel="Delete permanently"
        busy={purgeMut.isPending}
        onCancel={() => setPurgeTarget(null)}
        onConfirm={() => purgeTarget && purgeMut.mutate(purgeTarget)}
      />
    </div>
  );
}

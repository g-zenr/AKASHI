import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { ItemList, humanStatus, isDefaultStatus } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, listCls, sectionHeadingCls } from '../components/ui';
import { errorMessage, isDone } from '../lib/format';
import { submitItemMutation } from '../offline/client';
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItem } from '../views/registry';

const STATUSES = ['planning', 'active', 'on_hold', 'completed', 'cancelled'];

function toProjectInput(v: ItemFormValues) {
  return {
    title: v.title,
    body: v.body,
    status: v.status,
    priority: v.priority || null,
    pinned: v.pinned,
    dueDate: v.dueDate || null,
    startDate: v.startDate || null,
    tags: v.tags,
  };
}

export default function Projects() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ kind: 'restore' | 'unarchive' | 'toggleTask'; item: Item } | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const tasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const notesQuery = useItems(workspaceId, 'notes', { limit: 100 });
  const linkedTasksQuery = useItems(workspaceId, 'tasks', selectedId ? { projectId: selectedId, limit: 100 } : { limit: 1 });
  const linkedNotesQuery = useItems(workspaceId, 'notes', selectedId ? { projectId: selectedId, limit: 100 } : { limit: 1 });

  const projectItems = projectsQuery.data?.items;
  const projects = projectItems ?? [];
  const selected = projects.find((p) => p.id === selectedId) ?? null;
  const targets = useMemo(
    () => [...(projectItems ?? []), ...(tasksQuery.data?.items ?? []), ...(notesQuery.data?.items ?? [])],
    [projectItems, tasksQuery.data, notesQuery.data],
  );
  const linkedTasks = linkedTasksQuery.data?.items ?? [];
  const linkedNotes = linkedNotesQuery.data?.items ?? [];
  const doneCount = linkedTasks.filter((t) => isDone(t.status) || Boolean(t.completedAt)).length;
  const progress = linkedTasks.length === 0 ? null : Math.round((doneCount / linkedTasks.length) * 100);

  const createMut = useMutation({
    mutationFn: (v: ItemFormValues) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'projects', toProjectInput(v));
    },
    onSuccess: (created) => {
      if (workspaceId) invalidate(workspaceId, 'projects');
      setUndo(null);
      setShowForm(false);
      setSelectedId(created.id);
      setMessage(`Project “${created.title}” created.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: ({ item, v }: { item: Item; v: ItemFormValues }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchItem(workspaceId, 'projects', item.id, { ...toProjectInput(v), version: item.version });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'projects', updated);
      setUndo(null);
      setMessage(`Saved “${updated.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'projects');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const archiveMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchItem(workspaceId, 'projects', item.id, { archivedAt: new Date().toISOString(), version: item.version });
    },
    onSuccess: (updated) => {
      setConfirmArchive(false);
      setUndo({ kind: 'unarchive', item: updated });
      if (workspaceId) updateCached(workspaceId, 'projects', updated);
      setMessage(`Archived “${updated.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'projects');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'projects', item.id, item.version);
    },
    onSuccess: (r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setUndo({ kind: 'restore', item: r });
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      if (workspaceId) invalidate(workspaceId, 'projects');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'projects', item.id, item.version);
    },
    onSuccess: (restored) => {
      setUndo(null);
      setMessage(`Restored “${restored.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'projects');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const unarchiveMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchItem(workspaceId, 'projects', item.id, { archivedAt: null, version: item.version });
    },
    onSuccess: (updated) => {
      setUndo(null);
      setMessage(`Restored “${updated.title}”.`);
      if (workspaceId) {
        updateCached(workspaceId, 'projects', updated);
        invalidate(workspaceId, 'projects');
      }
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const toggleTaskMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task',
        op: isDone(item.status) || item.completedAt ? 'reopen' : 'complete',
        id: item.id, baseVersion: item.version, baseItem: item, patch: {},
      });
    },
    onSuccess: (result) => {
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', result.item);
        invalidate(workspaceId, 'tasks');
      }
      setUndo(isDone(result.item.status) ? { kind: 'toggleTask', item: result.item } : null);
      setMessage(result.queued
        ? `“${result.item.title}” ${isDone(result.item.status) ? 'completed' : 'reopened'} on this device — pending sync.`
        : `“${result.item.title}” ${isDone(result.item.status) ? 'completed' : 'reopened'}.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !projectsQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Projects"
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New project'}
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndo(null); }}
        onUndo={undo ? () => (undo.kind === 'restore' ? restoreMut.mutate(undo.item) : undo.kind === 'unarchive' ? unarchiveMut.mutate(undo.item) : toggleTaskMut.mutate(undo.item)) : undefined}
      />

      {showForm ? (
        <section aria-label="New project" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New project</h2>
          <ItemForm defaultStatus="planning" statuses={STATUSES} submitLabel="Create project" isPending={createMut.isPending} onSubmit={(v) => createMut.mutate(v)} />
        </section>
      ) : null}

      {projectsQuery.isLoading ? (
        <LoadingState label="Loading projects" />
      ) : projectsQuery.isError ? (
        <ErrorState message={errorMessage(projectsQuery.error)} onRetry={() => void projectsQuery.refetch()} />
      ) : projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          message="Create a project, then attach tasks and notes to it."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New project
            </button>
          }
        />
      ) : (
        <ListDetail
          hasSelection={Boolean(selected)}
          onBack={() => setSelectedId(null)}
          backLabel="Back to projects"
          list={<ItemList items={projects} timezone={tz} selectedId={selectedId} onSelect={(i) => setSelectedId(i.id)} label="Projects" />}
          detail={selected ? (
            <section aria-label="Project details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled project)'}</h2>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-500">
                  {!isDefaultStatus(selected) ? <span className={badgeCls}>{humanStatus(selected.status)}</span> : null}
                  {selected.dueDate ? <span className={badgeCls}>Target {selected.dueDate}</span> : null}
                </div>
              </div>

              <div aria-label="Project progress" className="rounded-md border border-zinc-200 px-3 py-2 dark:border-zinc-800">
                <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                  Progress: {progress === null ? 'no linked tasks yet' : `${progress}% (${doneCount}/${linkedTasks.length} tasks done)`}
                </p>
                {progress !== null ? (
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Tasks completed">
                    <div className="h-full bg-amber-600" style={{ width: `${progress}%` }} />
                  </div>
                ) : null}
              </div>

              <ItemForm
                key={selected.id}
                initialItem={selected}
                defaultStatus="planning"
                statuses={STATUSES}
                submitLabel="Save changes"
                isPending={patchMut.isPending}
                onSubmit={(v) => patchMut.mutate({ item: selected, v })}
              />
              <div className="flex flex-wrap gap-2">
                {!selected.archivedAt ? (
                  <button type="button" className={btnGhost} onClick={() => setConfirmArchive(true)}>
                    Archive project
                  </button>
                ) : null}
                <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
                  Delete project
                </button>
              </div>

              <section aria-label="Linked tasks">
                <h3 className={sectionHeadingCls}>Tasks in this project ({linkedTasks.length})</h3>
                {linkedTasksQuery.isLoading ? (
                  <p className="mt-1 text-sm text-zinc-500">Loading tasks…</p>
                ) : linkedTasks.length ? (
                  <div className="mt-2">
                    <ItemList
                      items={linkedTasks}
                      timezone={tz}
                      onToggleComplete={(t) => toggleTaskMut.mutate(t)}
                      onSelect={(t) => navigate(routeForItem('task', t.id))}
                      label="Project tasks"
                    />
                  </div>
                ) : (
                  <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No tasks linked yet. Open Tasks and assign a task to this project.</p>
                )}
              </section>

              <section aria-label="Linked notes">
                <h3 className={sectionHeadingCls}>Notes in this project ({linkedNotes.length})</h3>
                {linkedNotesQuery.isLoading ? (
                  <p className="mt-1 text-sm text-zinc-500">Loading notes…</p>
                ) : linkedNotes.length ? (
                  <ul className={listCls + " mt-2 divide-y divide-zinc-200 dark:divide-zinc-800"}>
                    {linkedNotes.map((n) => (
                      <li key={n.id} className="px-3 py-2 text-sm">
                        <button type="button" className="font-medium hover:underline" onClick={() => navigate(routeForItem('note', n.id))}>
                          {n.title || '(untitled note)'}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No notes assigned to this project yet.</p>
                )}
              </section>

              {workspaceId ? (
                <LinkManager
                  wsId={workspaceId}
                  itemId={selected.id}
                  targets={targets}
                  heading="Linked items"
                  onOpenItem={(i) => navigate(routeForItem(i.type, i.id))}
                />
              ) : null}
            </section>
          ) : null}
        />
      )}

      <ConfirmDialog
        open={confirmArchive && Boolean(selected)}
        title="Archive this project?"
        message={`“${selected?.title ?? ''}” will be marked archived. You can change its status back by editing it.`}
        confirmLabel="Archive project"
        busy={archiveMut.isPending}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() => selected && archiveMut.mutate(selected)}
      />
      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        title="Delete this project?"
        message={`“${selected?.title ?? ''}” will move to Trash.`}
        confirmLabel="Delete project"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => selected && deleteMut.mutate(selected)}
      />
    </div>
  );
}

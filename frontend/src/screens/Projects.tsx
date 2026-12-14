import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { ItemList, humanStatus } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { badgeCls, btnGhost, btnPrimary, cardCls } from '../components/ui';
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
    onSuccess: (_r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      if (workspaceId) invalidate(workspaceId, 'projects');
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
      if (result.queued) {
        setMessage(`“${result.item.title}” ${isDone(result.item.status) ? 'completed' : 'reopened'} on this device — pending sync.`);
      }
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !projectsQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Projects"
        description="Group tasks and notes, follow links, and see progress from completed tasks."
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New project'}
          </button>
        }
      />
      {message ? (
        <p role="status" className="mb-4 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {message}
        </p>
      ) : null}

      {showForm ? (
        <section aria-label="New project" className={`${cardCls} mb-5 p-4`}>
          <h2 className="mb-3 font-semibold">New project</h2>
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
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,460px)]">
          <ItemList items={projects} timezone={tz} selectedId={selectedId} onSelect={(i) => setSelectedId(i.id)} label="Projects" />
          {selected ? (
            <section aria-label="Project details" className={`${cardCls} space-y-5 p-4`}>
              <div>
                <h2 className="font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled project)'}</h2>
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-zinc-500">
                  <span className={badgeCls}>{humanStatus(selected.status)}</span>
                  {selected.dueDate ? <span className={badgeCls}>Target {selected.dueDate}</span> : null}
                </div>
              </div>

              <div aria-label="Project progress" className="rounded-md border border-zinc-200 px-3 py-2.5 dark:border-zinc-800">
                <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                  Progress: {progress === null ? 'no linked tasks yet' : `${progress}% (${doneCount}/${linkedTasks.length} tasks done)`}
                </p>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">Progress is completed linked tasks divided by all linked tasks.</p>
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
                <button type="button" className="inline-flex items-center rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800" onClick={() => setConfirmDelete(true)}>
                  Delete project
                </button>
              </div>

              <section aria-label="Linked tasks">
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-50">Tasks in this project ({linkedTasks.length})</h3>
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
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-50">Notes in this project ({linkedNotes.length})</h3>
                {linkedNotesQuery.isLoading ? (
                  <p className="mt-1 text-sm text-zinc-500">Loading notes…</p>
                ) : linkedNotes.length ? (
                  <ul className="mt-2 space-y-1.5">
                    {linkedNotes.map((n) => (
                      <li key={n.id} className="rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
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
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">Select a project to see its tasks, notes, links, and progress.</p>
          )}
        </div>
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

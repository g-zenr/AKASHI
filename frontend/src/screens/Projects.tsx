import { useMutation } from '@tanstack/react-query';
import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useGraph, useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { ItemList, humanStatus, isDefaultStatus } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, listCls, sectionHeadingCls } from '../components/ui';
import { errorMessage, isDone } from '../lib/format';
import { submitItemMutation } from '../offline/client';
import { blockedTaskIds, sortForColumn, taskColumn, type BoardMove, type TaskStatus } from '../lib/taskBoard';

const TaskBoard = lazy(() => import('../components/TaskBoard'));
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItem } from '../views/registry';

const STATUSES = ['planning', 'active', 'on_hold', 'completed', 'cancelled'];

function ProjectEditDetails({ projectId, children }: { projectId: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        className={btnGhost}
        aria-expanded={open}
        aria-controls={`project-edit-${projectId}`}
        onClick={() => setOpen((value) => !value)}
      >
        Edit details
      </button>
      {open ? (
        <div id={`project-edit-${projectId}`} className="mt-3 space-y-4">
          {children}
        </div>
      ) : null}
    </div>
  );
}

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
  const [undo, setUndo] = useState<
    | { kind: 'restore' | 'unarchive' | 'toggleTask'; item: Item }
    | { kind: 'status'; item: Item; prevStatus: string | null }
    | { kind: 'move'; item: Item; prevStatus: string | null; prevPosition: number | null }
    | null
  >(null);
  const [confirmCompleteProject, setConfirmCompleteProject] = useState(false);
  const [pendingBlockedMove, setPendingBlockedMove] = useState<{ item: Item; move: BoardMove } | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const tasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const notesQuery = useItems(workspaceId, 'notes', { limit: 100 });
  const linkedTasksQuery = useItems(workspaceId, 'tasks', selectedId ? { projectId: selectedId, limit: 100 } : { limit: 1 });
  const linkedNotesQuery = useItems(workspaceId, 'notes', selectedId ? { projectId: selectedId, limit: 100 } : { limit: 1 });
  const linkedDocsQuery = useItems(workspaceId, 'documents', selectedId ? { projectId: selectedId, limit: 100 } : { limit: 1 });
  const taskGraphQuery = useGraph(workspaceId, { type: 'task' });

  const projectItems = projectsQuery.data?.items;
  const projects = projectItems ?? [];
  const selected = projects.find((p) => p.id === selectedId) ?? null;
  const targets = useMemo(
    () => [...(projectItems ?? []), ...(tasksQuery.data?.items ?? []), ...(notesQuery.data?.items ?? [])],
    [projectItems, tasksQuery.data, notesQuery.data],
  );
  const linkedTasks = useMemo(() => linkedTasksQuery.data?.items ?? [], [linkedTasksQuery.data]);
  const linkedNotes = linkedNotesQuery.data?.items ?? [];
  const linkedDocs = linkedDocsQuery.data?.items ?? [];
  const unfinishedCount = linkedTasks.filter((t) => !isDone(t.status) && !t.completedAt).length;
  const blockedIds = useMemo(() => {
    const edges = (taskGraphQuery.data?.edges ?? [])
      .filter((e) => e.relation === 'depends_on')
      .map((e) => ({ sourceId: e.source, targetId: e.target, relation: e.relation }));
    return blockedTaskIds([...(tasksQuery.data?.items ?? []), ...linkedTasks], edges);
  }, [taskGraphQuery.data, tasksQuery.data, linkedTasks]);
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

  const statusMut = useMutation({
    mutationFn: ({ item, status }: { item: Item; status: string }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchItem(workspaceId, 'projects', item.id, { status, version: item.version });
    },
    onSuccess: (updated, vars) => {
      if (workspaceId) updateCached(workspaceId, 'projects', updated);
      setUndo({ kind: 'status', item: updated, prevStatus: vars.item.status });
      setMessage(`“${updated.title}” is now ${updated.status?.replace(/_/g, ' ')}.`);
      if (workspaceId) invalidate(workspaceId, 'projects');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const undoStatusMut = useMutation({
    mutationFn: (u: Extract<typeof undo, { kind: 'status' }>) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchItem(workspaceId, 'projects', u.item.id, { status: u.prevStatus ?? 'planning', version: u.item.version });
    },
    onSuccess: (updated) => {
      setUndo(null);
      setMessage(`“${updated.title}” restored to ${updated.status?.replace(/_/g, ' ')}.`);
      if (workspaceId) invalidate(workspaceId, 'projects');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const moveTaskMut = useMutation({
    mutationFn: async ({ item, move }: { item: Item; move: BoardMove }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'update', id: item.id,
        baseVersion: item.version, baseItem: item, patch: { status: move.status, position: move.position },
      });
    },
    onSuccess: (result, vars) => {
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', result.item);
        invalidate(workspaceId, 'tasks');
      }
      setUndo({ kind: 'move', item: result.item, prevStatus: vars.item.status, prevPosition: vars.item.position ?? null });
      setMessage(result.queued
        ? `Moved “${result.item.title}” on this device — pending sync.`
        : `Moved “${result.item.title}”.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const undoMoveMut = useMutation({
    mutationFn: async (u: Extract<typeof undo, { kind: 'move' }>) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'update', id: u.item.id,
        baseVersion: u.item.version, baseItem: u.item,
        patch: { status: u.prevStatus ?? 'todo', position: u.prevPosition },
      });
    },
    onSuccess: (result) => {
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', result.item);
        invalidate(workspaceId, 'tasks');
      }
      setUndo(null);
      setMessage(`Moved “${result.item.title}” back.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const addTaskMut = useMutation({
    mutationFn: async ({ title, status }: { title: string; status: TaskStatus }) => {
      if (!workspaceId || !selected) throw new Error('Select a project first');
      const column = sortForColumn(linkedTasks.filter((t) => taskColumn(t.status) === status));
      const position = column[0] ? (column[0].position ?? 1024) - 1024 : 1024;
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'create',
        patch: { title, status, position, projectId: selected.id },
      });
    },
    onSuccess: (result) => {
      if (workspaceId) invalidate(workspaceId, 'tasks');
      setMessage(result.queued
        ? `Task “${result.item.title}” added on this device — pending sync.`
        : `Task “${result.item.title}” added to this project.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const requestTaskMove = (item: Item, move: BoardMove) => {
    if (move.status === 'done' && taskColumn(item.status) !== 'done' && blockedIds.has(item.id)) {
      setPendingBlockedMove({ item, move });
      return;
    }
    moveTaskMut.mutate({ item, move });
  };

  const workflowActionsFor = (p: Item): { label: string; status: string }[] => {
    switch (p.status) {
      case 'active':
        return [
          { label: 'Put on hold', status: 'on_hold' },
          { label: 'Complete project', status: 'completed' },
          { label: 'Cancel project', status: 'cancelled' },
        ];
      case 'on_hold':
        return [
          { label: 'Resume', status: 'active' },
          { label: 'Complete project', status: 'completed' },
          { label: 'Cancel project', status: 'cancelled' },
        ];
      case 'completed':
        return [{ label: 'Reopen project', status: 'active' }];
      case 'cancelled':
        return [{ label: 'Reopen project', status: 'planning' }];
      default:
        return [
          { label: 'Start', status: 'active' },
          { label: 'Cancel project', status: 'cancelled' },
        ];
    }
  };

  const applyWorkflow = (p: Item, status: string) => {
    if (status === 'completed' && unfinishedCount > 0) {
      setConfirmCompleteProject(true);
      return;
    }
    statusMut.mutate({ item: p, status });
  };

  const onUndo = () => {
    if (!undo) return;
    if (undo.kind === 'restore') restoreMut.mutate(undo.item);
    else if (undo.kind === 'unarchive') unarchiveMut.mutate(undo.item);
    else if (undo.kind === 'toggleTask') toggleTaskMut.mutate(undo.item);
    else if (undo.kind === 'status') undoStatusMut.mutate(undo);
    else if (undo.kind === 'move') undoMoveMut.mutate(undo);
  };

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
        onUndo={undo ? onUndo : undefined}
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

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Next step: {workflowActionsFor(selected)[0]?.label ?? '—'}
                </span>
                {selected.startDate ? <span className={badgeCls}>Starts {selected.startDate}</span> : null}
                {workflowActionsFor(selected).map((a) => (
                  <button
                    key={a.status + a.label}
                    type="button"
                    className={btnGhost}
                    disabled={statusMut.isPending}
                    onClick={() => applyWorkflow(selected, a.status)}
                  >
                    {a.label}
                  </button>
                ))}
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

              <section aria-label="Project task board">
                <h3 className={sectionHeadingCls}>Task board ({linkedTasks.length})</h3>
                {linkedTasksQuery.isLoading ? (
                  <p className="mt-1 text-sm text-zinc-500">Loading tasks…</p>
                ) : (
                  <div className="mt-2">
                    <Suspense fallback={<LoadingState label="Loading project board" />}>
                      <TaskBoard
                        tasks={linkedTasks}
                        projects={projects.map((p) => ({ id: p.id, name: p.title || p.id }))}
                        timezone={tz}
                        blockedIds={blockedIds}
                        fixedProjectId={selected.id}
                        onOpen={(t) => navigate(routeForItem('task', t.id))}
                        onRequestMove={requestTaskMove}
                        onAdd={(title, status) => addTaskMut.mutate({ title, status })}
                        onToggleComplete={(t) => toggleTaskMut.mutate(t)}
                        onSetProject={(t) => setMessage(`Open “${t.title}” in Tasks to change its project.`)}
                      />
                    </Suspense>
                  </div>
                )}
              </section>

              <ProjectEditDetails key={selected.id} projectId={selected.id}>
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
              </ProjectEditDetails>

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

              <section aria-label="Linked documents">
                <h3 className={sectionHeadingCls}>Documents in this project ({linkedDocs.length})</h3>
                {linkedDocsQuery.isLoading ? (
                  <p className="mt-1 text-sm text-zinc-500">Loading documents…</p>
                ) : linkedDocs.length ? (
                  <ul className={listCls + " mt-2 divide-y divide-zinc-200 dark:divide-zinc-800"}>
                    {linkedDocs.map((d) => (
                      <li key={d.id} className="px-3 py-2 text-sm">
                        <button type="button" className="font-medium hover:underline" onClick={() => navigate(routeForItem('document', d.id))}>
                          {d.title || '(untitled document)'}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No documents assigned to this project yet.</p>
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
      <ConfirmDialog
        open={confirmCompleteProject && Boolean(selected)}
        title="Complete this project?"
        message={`“${selected?.title ?? ''}” still has ${unfinishedCount} unfinished task${unfinishedCount === 1 ? '' : 's'}. Complete the project anyway?`}
        confirmLabel="Complete project anyway"
        busy={statusMut.isPending}
        onCancel={() => setConfirmCompleteProject(false)}
        onConfirm={() => {
          setConfirmCompleteProject(false);
          if (selected) statusMut.mutate({ item: selected, status: 'completed' });
        }}
      />
      <ConfirmDialog
        open={Boolean(pendingBlockedMove)}
        title="Complete a blocked task?"
        message={`“${pendingBlockedMove?.item.title ?? ''}” is blocked by an unfinished task. Move it to Done anyway?`}
        confirmLabel="Move to done anyway"
        busy={moveTaskMut.isPending}
        onCancel={() => setPendingBlockedMove(null)}
        onConfirm={() => {
          if (pendingBlockedMove) moveTaskMut.mutate(pendingBlockedMove);
          setPendingBlockedMove(null);
        }}
      />
    </div>
  );
}

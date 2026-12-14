import { useMutation } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useGraph, useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import { ApiError, type Item, type ItemInput } from '../api/types';
import { ItemForm, extractRecurrence, valuesToData, type ItemFormValues } from '../components/ItemForm';
import { ItemList, humanStatus } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { ConfirmDialog } from '../components/Dialog';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar, ToolbarField, VersionConflictBanner } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, inputCls, sectionHeadingCls } from '../components/ui';
import { errorMessage, isDone } from '../lib/format';
import {
  TASK_COLUMNS,
  TASK_STATUSES,
  blockedTaskIds,
  sortForColumn,
  taskColumn,
  type BoardMove,
  type TaskStatus,
} from '../lib/taskBoard';
import { useSelectedId } from '../lib/useSelectedId';
import { submitItemMutation } from '../offline/client';
import { useWorkspace } from '../workspace/WorkspaceContext';

const TaskBoard = lazy(() => import('../components/TaskBoard'));

const STATUS_LABEL: Record<string, string> = {
  backlog: 'Backlog',
  todo: 'To do',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  cancelled: 'Cancelled',
};

function toInput(v: ItemFormValues, baseData: Record<string, unknown>): ItemInput {
  return {
    title: v.title,
    body: v.body,
    status: v.status,
    priority: v.priority || null,
    pinned: v.pinned,
    dueDate: v.dueDate || null,
    startDate: v.startDate || null,
    projectId: v.projectId || null,
    tags: v.tags,
    data: valuesToData(v, baseData),
  };
}

type UndoState =
  | { kind: 'toggle' | 'restore'; item: Item }
  | { kind: 'move'; item: Item; prevStatus: string | null; prevPosition: number | null };

export default function Tasks() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const [params] = useSearchParams();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();

  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>(() => params.get('project') ?? '');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [view, setView] = useState<'list' | 'board'>(() => {
    try {
      return localStorage.getItem('akashi-tasks-view') === 'list' ? 'list' : 'board';
    } catch {
      return 'board';
    }
  });
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [conflict, setConflict] = useState<{ current: Item; values: ItemFormValues } | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingBlockedMove, setPendingBlockedMove] = useState<{ item: Item; move: BoardMove } | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setQ(qInput.trim()), 300);
    return () => window.clearTimeout(t);
  }, [qInput]);

  useEffect(() => {
    try {
      localStorage.setItem('akashi-tasks-view', view);
    } catch {
      /* ignore */
    }
  }, [view]);

  useEffect(() => {
    if (view !== 'board' || !selectedId) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, selectedId, setSelectedId]);

  const listParams = useMemo(
    () => ({
      ...(q ? { q } : {}),
      ...(projectFilter === '__none__' ? { projectId: 'null' } : projectFilter ? { projectId: projectFilter } : {}),
      ...(tagFilter.trim() ? { tag: tagFilter.trim() } : {}),
      sort: 'position',
      limit: 100,
    }),
    [q, projectFilter, tagFilter],
  );
  const tasksQuery = useItems(workspaceId, 'tasks', listParams);
  const allTasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const subtasksQuery = useItems(workspaceId, 'tasks', selectedId ? { parentId: selectedId, limit: 100 } : { limit: 1 });
  const taskGraphQuery = useGraph(workspaceId, { type: 'task' });

  const projects = (projectsQuery.data?.items ?? []).map((p) => ({ id: p.id, name: p.title || p.id }));
  const allItems = useMemo(() => tasksQuery.data?.items ?? [], [tasksQuery.data]);
  const baseFiltered = priorityFilter
    ? allItems.filter((t) => (t.priority ?? 0) === Number(priorityFilter))
    : allItems;
  const filtered = statusFilter === 'all' ? baseFiltered : baseFiltered.filter((t) => taskColumn(t.status) === statusFilter);
  const selected = allItems.find((t) => t.id === selectedId) ?? (allTasksQuery.data?.items ?? []).find((t) => t.id === selectedId) ?? null;
  const subtasks = subtasksQuery.data?.items ?? [];

  const blockedIds = useMemo(() => {
    const edges = (taskGraphQuery.data?.edges ?? [])
      .filter((e) => e.relation === 'depends_on')
      .map((e) => ({ sourceId: e.source, targetId: e.target, relation: e.relation }));
    const pool = [...(allTasksQuery.data?.items ?? []), ...allItems];
    return blockedTaskIds(pool, edges);
  }, [taskGraphQuery.data, allTasksQuery.data, allItems]);

  const handleError = (e: unknown, values?: ItemFormValues) => {
    if (e instanceof ApiError && e.isVersionConflict && e.currentItem && values) {
      setConflict({ current: e.currentItem, values });
      setMessage(null);
    } else {
      setMessage(errorMessage(e));
    }
  };

  const createMut = useMutation({
    mutationFn: (v: ItemFormValues) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'create',
        patch: { ...toInput(v, {}), data: valuesToData(v, {}) },
      });
    },
    onSuccess: (result) => {
      const created = result.item;
      if (workspaceId) updateCached(workspaceId, 'tasks', created);
      if (workspaceId) invalidate(workspaceId, 'tasks');
      setShowForm(false);
      setUndo(null);
      // In board view the new card is the feedback; the drawer opens on click.
      if (view === 'list') setSelectedId(created.id);
      setMessage(result.queued
        ? `Task “${created.title}” saved on this device — pending sync.`
        : `Task “${created.title}” created.`);
    },
    onError: (e) => handleError(e),
  });

  const patchMut = useMutation({
    mutationFn: ({ item, v, version }: { item: Item; v: ItemFormValues; version: number }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'update', id: item.id,
        baseVersion: version, baseItem: item, patch: toInput(v, item.data),
      });
    },
    onSuccess: (result, vars) => {
      const updated = result.item;
      if (workspaceId) updateCached(workspaceId, 'tasks', updated);
      setUndo(null);
      setConflict(null);
      setMessage(result.queued
        ? `Saved “${vars.item.title || updated.title}” on this device — pending sync.`
        : `Saved “${vars.item.title || updated.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'tasks');
    },
    onError: (e, vars) => handleError(e, vars.v),
  });

  const toggleMut = useMutation({
    mutationFn: async (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      const op = isDone(item.status) || item.completedAt ? 'reopen' as const : 'complete' as const;
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op, id: item.id,
        baseVersion: item.version, baseItem: item, patch: {},
      });
    },
    onSuccess: (result) => {
      const updated = result.item;
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', updated);
        invalidate(workspaceId, 'tasks');
      }
      setUndo(isDone(updated.status) ? { kind: 'toggle', item: updated } : null);
      setMessage(result.queued
        ? `“${updated.title}” ${isDone(updated.status) ? 'completed' : 'reopened'} on this device — pending sync.`
        : `“${updated.title}” ${isDone(updated.status) ? 'completed' : 'reopened'}.`);
    },
    onError: (e) => handleError(e),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'restore', id: item.id,
        baseVersion: item.version, baseItem: item, patch: {},
      });
    },
    onSuccess: (result) => {
      setUndo(null);
      setMessage(`Restored “${result.item.title}”.`);
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', result.item);
        invalidate(workspaceId, 'tasks');
      }
    },
    onError: (e) => handleError(e),
  });

  const moveMut = useMutation({
    mutationFn: async ({ item, move }: { item: Item; move: BoardMove }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'update', id: item.id,
        baseVersion: item.version, baseItem: item,
        patch: { status: move.status, position: move.position },
      });
    },
    onSuccess: (result, vars) => {
      const updated = result.item;
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', updated);
        invalidate(workspaceId, 'tasks');
      }
      setUndo({ kind: 'move', item: updated, prevStatus: vars.item.status, prevPosition: vars.item.position ?? null });
      setMessage(result.queued
        ? `Moved “${updated.title}” to ${STATUS_LABEL[vars.move.status]} on this device — pending sync.`
        : `Moved “${updated.title}” to ${STATUS_LABEL[vars.move.status]}.`);
    },
    onError: (e) => handleError(e),
  });

  const undoMoveMut = useMutation({
    mutationFn: async (u: Extract<UndoState, { kind: 'move' }>) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'update', id: u.item.id,
        baseVersion: u.item.version, baseItem: u.item,
        patch: { status: u.prevStatus ?? 'todo', position: u.prevPosition },
      });
    },
    onSuccess: (result, vars) => {
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', result.item);
        invalidate(workspaceId, 'tasks');
      }
      setUndo(null);
      setMessage(`Moved “${vars.item.title}” back.`);
    },
    onError: (e) => handleError(e),
  });

  const setProjectMut = useMutation({
    mutationFn: async ({ item, projectId }: { item: Item; projectId: string | null }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'update', id: item.id,
        baseVersion: item.version, baseItem: item, patch: { projectId },
      });
    },
    onSuccess: (result, vars) => {
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', result.item);
        invalidate(workspaceId, 'tasks');
      }
      const name = vars.projectId ? projects.find((p) => p.id === vars.projectId)?.name : null;
      setMessage(result.queued
        ? `“${vars.item.title}” ${name ? `moved to ${name}` : 'removed from its project'} on this device — pending sync.`
        : `“${vars.item.title}” ${name ? `moved to ${name}` : 'removed from its project'}.`);
    },
    onError: (e) => handleError(e),
  });

  const columnAddMut = useMutation({
    mutationFn: async ({ title, status }: { title: string; status: TaskStatus }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      const column = sortForColumn(allItems.filter((t) => taskColumn(t.status) === status));
      const position = column[0] ? (column[0].position ?? 1024) - 1024 : 1024;
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'create',
        patch: {
          title,
          status,
          position,
          projectId: projectFilter && projectFilter !== '__none__' ? projectFilter : null,
        },
      });
    },
    onSuccess: (result, vars) => {
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', result.item);
        invalidate(workspaceId, 'tasks');
      }
      setMessage(result.queued
        ? `Task “${result.item.title}” added on this device — pending sync.`
        : `Task “${result.item.title}” added to ${STATUS_LABEL[vars.status]}.`);
    },
    onError: (e) => handleError(e),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'delete', id: item.id,
        baseVersion: item.version, baseItem: item, patch: {},
      });
    },
    onSuccess: (result, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setUndo({ kind: 'restore', item: result.item });
      setMessage(result.queued
        ? `Deleted “${item.title}” on this device — pending sync. Find it in Trash after sync.`
        : `Deleted “${item.title}”. Find it in Trash to restore.`);
      if (workspaceId) invalidate(workspaceId, 'tasks');
    },
    onError: (e) => handleError(e),
  });

  const [subTitle, setSubTitle] = useState('');
  const subtaskMut = useMutation({
    mutationFn: () => {
      if (!workspaceId || !selected) throw new Error('Select a task first');
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'create',
        patch: {
          title: subTitle.trim(),
          status: 'todo',
          parentId: selected.id,
          projectId: selected.projectId,
        },
      });
    },
    onSuccess: () => {
      setSubTitle('');
      if (workspaceId) invalidate(workspaceId, 'tasks');
    },
    onError: (e) => handleError(e),
  });

  const requestMove = (item: Item, move: BoardMove) => {
    if (move.status === 'done' && taskColumn(item.status) !== 'done' && blockedIds.has(item.id)) {
      setPendingBlockedMove({ item, move });
      return;
    }
    moveMut.mutate({ item, move });
  };

  const onUndo = () => {
    if (!undo) return;
    if (undo.kind === 'toggle') toggleMut.mutate(undo.item);
    else if (undo.kind === 'restore') restoreMut.mutate(undo.item);
    else if (undo.kind === 'move') undoMoveMut.mutate(undo);
  };

  if (!workspaceId && !tasksQuery.isLoading) return <NoWorkspaceState />;

  const rec = selected ? extractRecurrence(selected) : null;

  const taskDetail = selected ? (
    <section aria-label="Task details" className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled task)'}</h2>
        <div className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-500">
          <span className={badgeCls}>{humanStatus(selected.status)}</span>
          {rec && rec.freq !== 'none' ? <span className={badgeCls}>Repeats {rec.freq} every {rec.interval}</span> : null}
          {selected.dueDate ? <span className={badgeCls}>Due {selected.dueDate}</span> : null}
          {blockedIds.has(selected.id) ? <span className="font-semibold text-red-600 dark:text-red-400">Blocked</span> : null}
        </div>
      </div>
      <ItemForm
        key={`${selected.id}-${resetKey}-${conflict ? 'conflict' : 'edit'}`}
        initialItem={selected}
        defaultStatus="todo"
        statuses={[...TASK_STATUSES]}
        projects={projects}
        showRecurrence
        submitLabel="Save changes"
        isPending={patchMut.isPending}
        onSubmit={(v) => patchMut.mutate({ item: selected, v, version: selected.version })}
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnGhost} onClick={() => toggleMut.mutate(selected)}>
          {isDone(selected.status) || selected.completedAt ? 'Reopen task' : 'Complete task'}
        </button>
        <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
          Delete task
        </button>
      </div>

      <section aria-label="Subtasks">
        <h3 className={sectionHeadingCls}>Subtasks</h3>
        {subtasks.length ? (
          <ul className="mt-2 space-y-2">
            {subtasks.map((s) => (
              <li key={s.id} className="flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-amber-700"
                  checked={isDone(s.status) || Boolean(s.completedAt)}
                  onChange={() => toggleMut.mutate(s)}
                  aria-label={`${isDone(s.status) ? 'Reopen' : 'Complete'} subtask ${s.title}`}
                />
                <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => setSelectedId(s.id)}>
                  {s.title || '(untitled)'}
                </button>
                <span className="text-xs text-zinc-500">{humanStatus(s.status)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No subtasks yet.</p>
        )}
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (subTitle.trim()) subtaskMut.mutate();
          }}
        >
          <label htmlFor="subtask-title" className="sr-only">New subtask title</label>
          <input id="subtask-title" className={inputCls} value={subTitle} onChange={(e) => setSubTitle(e.target.value)} placeholder="New subtask…" />
          <button type="submit" className={btnGhost} disabled={subtaskMut.isPending || !subTitle.trim()}>
            Add
          </button>
        </form>
      </section>

      {workspaceId ? (
        <LinkManager
          wsId={workspaceId}
          itemId={selected.id}
          targets={allTasksQuery.data?.items ?? []}
          fixedRelation="depends_on"
          heading="Dependencies (blocked by)"
          onOpenItem={(i) => setSelectedId(i.id)}
        />
      ) : null}
    </section>
  ) : null;

  const boardVisibleStatuses: TaskStatus[] = statusFilter === 'all'
    ? TASK_COLUMNS.map((c) => c.status)
    : [statusFilter as TaskStatus];

  return (
    <div>
      <PageHeader
        title="Tasks"
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New task'}
          </button>
        }
      />

      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndo(null); }}
        onUndo={undo ? onUndo : undefined}
      />
      {conflict && selected ? (
        <div className="mb-4">
          <VersionConflictBanner
            current={conflict.current}
            busy={patchMut.isPending}
            onUseServer={() => {
              if (workspaceId) updateCached(workspaceId, 'tasks', conflict.current);
              setConflict(null);
              setResetKey((k) => k + 1);
              if (workspaceId) invalidate(workspaceId, 'tasks');
            }}
            onKeepMine={() =>
              patchMut.mutate({ item: selected, v: conflict.values, version: conflict.current.version })
            }
          />
        </div>
      ) : null}

      <Toolbar ariaLabel="Task filters">
        <ToolbarField grow label="Search" htmlFor="task-search">
          <input id="task-search" className={inputCls} value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search tasks…" />
        </ToolbarField>
        <ToolbarField grow label="Status" htmlFor="task-status-filter">
          <select id="task-status-filter" className={inputCls} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All statuses</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>{STATUS_LABEL[s]}</option>
            ))}
          </select>
        </ToolbarField>
        <ToolbarField grow label="Project" htmlFor="task-project-filter">
          <select id="task-project-filter" className={inputCls} value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
            <option value="">All projects</option>
            <option value="__none__">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </ToolbarField>
        <ToolbarField grow label="Priority" htmlFor="task-priority-filter">
          <select id="task-priority-filter" className={inputCls} value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
            <option value="">All priorities</option>
            <option value="3">High</option>
            <option value="2">Medium</option>
            <option value="1">Low</option>
          </select>
        </ToolbarField>
        <ToolbarField grow label="Tag" htmlFor="task-tag-filter">
          <input id="task-tag-filter" className={inputCls} value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} placeholder="tag" />
        </ToolbarField>
        <div className="flex rounded-md border border-zinc-300 dark:border-zinc-700" role="group" aria-label="Task view">
          <button type="button" aria-pressed={view === 'list'} className={`px-3 py-2 text-sm ${view === 'list' ? 'bg-amber-700 text-white' : ''}`} onClick={() => setView('list')}>
            List
          </button>
          <button type="button" aria-pressed={view === 'board'} className={`px-3 py-2 text-sm ${view === 'board' ? 'bg-amber-700 text-white' : ''}`} onClick={() => setView('board')}>
            Board
          </button>
        </div>
      </Toolbar>

      {showForm ? (
        <section aria-label="New task" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New task</h2>
          <ItemForm
            defaultStatus="todo"
            statuses={[...TASK_STATUSES]}
            projects={projects}
            showRecurrence
            submitLabel="Create task"
            isPending={createMut.isPending}
            onSubmit={(v) => createMut.mutate(v)}
          />
        </section>
      ) : null}

      {tasksQuery.isLoading ? (
        <LoadingState label="Loading tasks" />
      ) : tasksQuery.isError ? (
        <ErrorState message={errorMessage(tasksQuery.error)} onRetry={() => void tasksQuery.refetch()} />
      ) : view === 'list' ? (
        filtered.length === 0 ? (
          <EmptyState
            title="No tasks match"
            message="Try clearing filters, or create a task."
            action={
              <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
                New task
              </button>
            }
          />
        ) : (
          <ListDetail
            hasSelection={Boolean(selected)}
            onBack={() => setSelectedId(null)}
            backLabel="Back to tasks"
            list={
              <ItemList
                items={filtered}
                timezone={tz}
                selectedId={selectedId}
                onSelect={(i) => setSelectedId(i.id)}
                onToggleComplete={(i) => toggleMut.mutate(i)}
                label="Tasks"
              />
            }
            detail={selected ? (
              <section aria-label="Task details pane" className={`${cardCls} p-4 lg:h-full lg:overflow-y-auto`}>
                {taskDetail}
              </section>
            ) : null}
          />
        )
      ) : (
        <>
          <Suspense fallback={<LoadingState label="Loading board" />}>
            <TaskBoard
              tasks={baseFiltered}
              projects={projects}
              timezone={tz}
              blockedIds={blockedIds}
              visibleStatuses={boardVisibleStatuses}
              onOpen={(i) => setSelectedId(i.id)}
              onRequestMove={requestMove}
              onAdd={(title, status) => columnAddMut.mutate({ title, status })}
              onToggleComplete={(i) => toggleMut.mutate(i)}
              onSetProject={(i, pid) => setProjectMut.mutate({ item: i, projectId: pid })}
            />
          </Suspense>
          {selected ? (
            <div className="pointer-events-none fixed inset-0 z-40" role="dialog" aria-modal="false" aria-label="Task details">
              <aside className="pointer-events-auto absolute inset-y-0 right-0 w-full overflow-y-auto border-l border-zinc-200 bg-white p-4 shadow-xl sm:max-w-[520px] dark:border-zinc-800 dark:bg-zinc-950">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">Task details</h2>
                  <button type="button" className={btnGhost} onClick={() => setSelectedId(null)} aria-label="Close details">
                    <X className="h-4 w-4" aria-hidden /> Close
                  </button>
                </div>
                {taskDetail}
              </aside>
            </div>
          ) : null}
        </>
      )}

      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        title="Delete this task?"
        message={`“${selected?.title ?? ''}” will move to Trash. You can restore it from Trash.`}
        confirmLabel="Delete task"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => selected && deleteMut.mutate(selected)}
      />
      <ConfirmDialog
        open={Boolean(pendingBlockedMove)}
        title="Complete a blocked task?"
        message={`“${pendingBlockedMove?.item.title ?? ''}” is blocked by an unfinished task. Move it to Done anyway?`}
        confirmLabel="Move to done anyway"
        busy={moveMut.isPending}
        onCancel={() => setPendingBlockedMove(null)}
        onConfirm={() => {
          if (pendingBlockedMove) moveMut.mutate(pendingBlockedMove);
          setPendingBlockedMove(null);
        }}
      />
    </div>
  );
}

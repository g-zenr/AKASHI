import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import { ApiError, type Item, type ItemInput } from '../api/types';
import { ItemForm, extractRecurrence, valuesToData, type ItemFormValues } from '../components/ItemForm';
import { ItemList, humanStatus } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { ConfirmDialog } from '../components/Dialog';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar, ToolbarField, VersionConflictBanner } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, inputCls, sectionHeadingCls } from '../components/ui';
import { errorMessage, isDone, taskBucket } from '../lib/format';
import { useSelectedId } from '../lib/useSelectedId';
import { submitItemMutation } from '../offline/client';
import { useWorkspace } from '../workspace/WorkspaceContext';

const BUCKETS = [
  { id: 'todo', label: 'To do', status: 'todo' },
  { id: 'in_progress', label: 'In progress', status: 'in_progress' },
  { id: 'done', label: 'Done', status: 'done' },
] as const;

type BucketId = (typeof BUCKETS)[number]['id'];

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

export default function Tasks() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const [params] = useSearchParams();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();

  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [view, setView] = useState<'list' | 'board'>(() => {
    try {
      return localStorage.getItem('akashi-tasks-view') === 'board' ? 'board' : 'list';
    } catch {
      return 'list';
    }
  });
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ kind: 'toggle' | 'restore'; item: Item } | null>(null);
  const [conflict, setConflict] = useState<{ current: Item; values: ItemFormValues } | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);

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

  const listParams = useMemo(
    () => ({
      ...(q ? { q } : {}),
      ...(projectFilter ? { projectId: projectFilter } : {}),
      ...(tagFilter.trim() ? { tag: tagFilter.trim() } : {}),
      limit: 100,
    }),
    [q, projectFilter, tagFilter],
  );
  const tasksQuery = useItems(workspaceId, 'tasks', listParams);
  const allTasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const subtasksQuery = useItems(workspaceId, 'tasks', selectedId ? { parentId: selectedId, limit: 100 } : { limit: 1 });

  const projects = (projectsQuery.data?.items ?? []).map((p) => ({ id: p.id, name: p.title || p.id }));
  const allItems = tasksQuery.data?.items ?? [];
  const filtered = statusFilter === 'all' ? allItems : allItems.filter((t) => taskBucket(t.status) === statusFilter);
  const selected = allItems.find((t) => t.id === selectedId) ?? (allTasksQuery.data?.items ?? []).find((t) => t.id === selectedId) ?? null;
  const subtasks = subtasksQuery.data?.items ?? [];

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
      setSelectedId(created.id);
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
    mutationFn: async ({ item, target }: { item: Item; target: BucketId }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      const current = taskBucket(item.status);
      const base = { workspaceId, collection: 'tasks' as const, type: 'task', id: item.id, baseVersion: item.version, baseItem: item };
      if (target === 'done' && current !== 'done') return submitItemMutation({ ...base, op: 'complete', patch: {} });
      if (target === 'todo' && current === 'done') return submitItemMutation({ ...base, op: 'reopen', patch: {} });
      const status = BUCKETS.find((b) => b.id === target)?.status ?? 'todo';
      return submitItemMutation({ ...base, op: 'update', patch: { status } });
    },
    onSuccess: (result) => {
      const updated = result.item;
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', updated);
        invalidate(workspaceId, 'tasks');
      }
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

  const moveBy = (item: Item, delta: 1 | -1) => {
    const idx = BUCKETS.findIndex((b) => b.id === taskBucket(item.status));
    const next = Math.min(2, Math.max(0, idx + delta));
    moveMut.mutate({ item, target: BUCKETS[next].id });
  };

  const cardKey = (e: KeyboardEvent, item: Item) => {
    if (!e.altKey) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveBy(item, 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveBy(item, -1);
    }
  };

  if (!workspaceId && !tasksQuery.isLoading) return <NoWorkspaceState />;

  const rec = selected ? extractRecurrence(selected) : null;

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
        onUndo={undo ? () => (undo.kind === 'toggle' ? toggleMut.mutate(undo.item) : restoreMut.mutate(undo.item)) : undefined}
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
            {BUCKETS.map((b) => (
              <option key={b.id} value={b.id}>{b.label}</option>
            ))}
          </select>
        </ToolbarField>
        <ToolbarField grow label="Project" htmlFor="task-project-filter">
          <select id="task-project-filter" className={inputCls} value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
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
            statuses={BUCKETS.map((b) => b.status)}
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
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No tasks match"
          message="Try clearing filters, or create a task."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New task
            </button>
          }
        />
      ) : view === 'list' ? (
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
            <section aria-label="Task details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled task)'}</h2>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-500">
                  <span className={badgeCls}>{humanStatus(selected.status)}</span>
                  {rec && rec.freq !== 'none' ? <span className={badgeCls}>Repeats {rec.freq} every {rec.interval}</span> : null}
                  {selected.dueDate ? <span className={badgeCls}>Due {selected.dueDate}</span> : null}
                </div>
              </div>
              <ItemForm
                key={`${selected.id}-${resetKey}-${conflict ? 'conflict' : 'edit'}`}
                initialItem={selected}
                defaultStatus="todo"
                statuses={BUCKETS.map((b) => b.status)}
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
          ) : null}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-3">
          {BUCKETS.map((bucket, bi) => {
            const col = filtered.filter((t) => taskBucket(t.status) === bucket.id);
            return (
              <section key={bucket.id} aria-label={`${bucket.label} column`} className="min-w-0">
                <h2 className={`${sectionHeadingCls} mb-2 truncate`}>
                  {bucket.label} <span className="text-sm font-normal text-zinc-500">({col.length})</span>
                </h2>
                <ul className="space-y-2">
                  {col.map((t) => (
                    <li key={t.id}>
                      <article className={`${cardCls} px-3 py-2`}>
                        <button
                          type="button"
                          className="block w-full text-left font-medium text-zinc-900 dark:text-zinc-50"
                          aria-label={`${t.title || 'Untitled task'}. ${bucket.label}. Press Alt plus left or right arrow keys to move.`}
                          onKeyDown={(e) => cardKey(e, t)}
                          onClick={() => { setView('list'); setSelectedId(t.id); }}
                        >
                          {t.title || '(untitled)'}
                        </button>
                        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                          {t.dueDate ? `Due ${t.dueDate} · ` : ''}
                          {humanStatus(t.status)}
                        </p>
                        <div className="mt-2 flex gap-2">
                          <button type="button" className={`${btnGhost} px-2 py-1 text-xs`} disabled={bi === 0} onClick={() => moveBy(t, -1)} aria-label={`Move ${t.title} back`}>
                            ← Back
                          </button>
                          <button type="button" className={`${btnGhost} px-2 py-1 text-xs`} disabled={bi === 2} onClick={() => moveBy(t, 1)} aria-label={`Move ${t.title} forward`}>
                            Forward →
                          </button>
                        </div>
                      </article>
                    </li>
                  ))}
                  {col.length === 0 ? <li className="text-sm text-zinc-500 dark:text-zinc-400">No tasks here.</li> : null}
                </ul>
              </section>
            );
          })}
        </div>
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
    </div>
  );
}

import { useMutation } from '@tanstack/react-query';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { ItemList, isDefaultStatus } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, inputCls, labelCls, sectionHeadingCls } from '../components/ui';
import { errorMessage } from '../lib/format';
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItemObject } from '../views/registry';

const STATUSES = ['active', 'achieved', 'abandoned'];

function isAchieved(status: string | null): boolean {
  return status === 'achieved';
}

function GoalEditor({
  initialItem,
  projects,
  submitLabel,
  isPending,
  onSubmit,
}: {
  initialItem?: Item | null;
  projects: { id: string; name: string }[];
  submitLabel: string;
  isPending?: boolean;
  onSubmit: (values: ItemFormValues, progress: number) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const [progressText, setProgressText] = useState(
    typeof initialItem?.data.progress === 'number' ? String(initialItem.data.progress) : '0',
  );
  const [error, setError] = useState<string | null>(null);
  const submit = (values: ItemFormValues) => {
    const progress = Number(progressText);
    if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
      setError('Progress must be a whole number between 0 and 100.');
      return;
    }
    setError(null);
    onSubmit(values, progress);
  };
  return (
    <ItemForm
      initialItem={initialItem ?? undefined}
      defaultStatus="active"
      statuses={STATUSES}
      projects={projects}
      submitLabel={submitLabel}
      isPending={isPending}
      onSubmit={submit}
    >
      <div>
        <label htmlFor={`${uid}-progress`} className={labelCls}>Progress (%)</label>
        <input
          id={`${uid}-progress`}
          type="number"
          min={0}
          max={100}
          step={1}
          className={inputCls}
          value={progressText}
          onChange={(e) => setProgressText(e.target.value)}
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : null}
    </ItemForm>
  );
}

export default function Goals() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ kind: 'goal' | 'toggleMs' | 'restoreMs'; item: Item } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [msTitle, setMsTitle] = useState('');
  const [msDue, setMsDue] = useState('');

  const goalsQuery = useItems(workspaceId, 'goals', { limit: 100 });
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const tasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const notesQuery = useItems(workspaceId, 'notes', { limit: 100 });
  const milestonesQuery = useItems(workspaceId, 'milestones', selectedId ? { parentId: selectedId, limit: 100 } : { limit: 1 });
  const goals = goalsQuery.data?.items ?? [];
  const selected = goals.find((g) => g.id === selectedId) ?? null;
  const milestones = milestonesQuery.data?.items ?? [];
  const doneMs = milestones.filter((m) => isAchieved(m.status)).length;
  const manualProgress = typeof selected?.data.progress === 'number' ? selected.data.progress : 0;
  const progress = milestones.length > 0 ? Math.round((doneMs / milestones.length) * 100) : manualProgress;
  const projects = (projectsQuery.data?.items ?? []).map((p) => ({ id: p.id, name: p.title || p.id }));
  const targets = useMemo(
    () => [...(projectsQuery.data?.items ?? []), ...(tasksQuery.data?.items ?? []), ...(notesQuery.data?.items ?? []), ...(goalsQuery.data?.items ?? [])],
    [projectsQuery.data, tasksQuery.data, notesQuery.data, goalsQuery.data],
  );

  const refresh = () => {
    if (workspaceId) {
      invalidate(workspaceId, 'goals');
      invalidate(workspaceId, 'milestones');
    }
  };

  const createMut = useMutation({
    mutationFn: ({ values, progress: p }: { values: ItemFormValues; progress: number }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'goals', {
        title: values.title,
        body: values.body,
        status: values.status,
        priority: values.priority || null,
        pinned: values.pinned,
        projectId: values.projectId || null,
        dueDate: values.dueDate || null,
        tags: values.tags,
        data: { progress: p },
      });
    },
    onSuccess: (created) => {
      refresh();
      setShowForm(false);
      setSelectedId(created.id);
      setMessage(`Goal “${created.title}” created.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: ({ values, progress: p }: { values: ItemFormValues; progress: number }) => {
      if (!workspaceId || !selected) throw new Error('No goal selected');
      return api.patchItem(workspaceId, 'goals', selected.id, {
        title: values.title,
        body: values.body,
        status: values.status,
        priority: values.priority || null,
        pinned: values.pinned,
        projectId: values.projectId || null,
        dueDate: values.dueDate || null,
        tags: values.tags,
        data: { ...selected.data, progress: p },
        version: selected.version,
      });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'goals', updated);
      setMessage(`Saved “${updated.title}”.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const addMsMut = useMutation({
    mutationFn: () => {
      if (!workspaceId || !selected) throw new Error('No goal selected');
      return api.createItem(workspaceId, 'milestones', {
        title: msTitle.trim(),
        status: 'pending',
        parentId: selected.id,
        dueDate: msDue || null,
      });
    },
    onSuccess: (created) => {
      setMsTitle('');
      setMsDue('');
      setMessage(`Milestone “${created.title}” added.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const toggleMsMut = useMutation({
    mutationFn: (m: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchItem(workspaceId, 'milestones', m.id, {
        status: isAchieved(m.status) ? 'pending' : 'achieved',
        version: m.version,
      });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'milestones', updated);
      setUndo(isAchieved(updated.status) ? { kind: 'toggleMs', item: updated } : null);
      setMessage(`Milestone “${updated.title}” ${isAchieved(updated.status) ? 'done' : 'reopened'}.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMsMut = useMutation({
    mutationFn: (m: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'milestones', m.id, m.version);
    },
    onSuccess: (r, m) => {
      setUndo({ kind: 'restoreMs', item: r });
      setMessage(`Milestone “${m.title}” deleted. Find it in Trash to restore.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'goals', item.id, item.version);
    },
    onSuccess: (r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setUndo({ kind: 'goal', item: r });
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreGoalMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'goals', item.id, item.version);
    },
    onSuccess: (restored) => {
      setUndo(null);
      setMessage(`Restored “${restored.title}”.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMsMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'milestones', item.id, item.version);
    },
    onSuccess: (restored) => {
      setUndo(null);
      setMessage(`Restored “${restored.title}”.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const submitMilestone = (e: FormEvent) => {
    e.preventDefault();
    if (msTitle.trim()) addMsMut.mutate();
  };

  if (!workspaceId && !goalsQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Goals"
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New goal'}
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndo(null); }}
        onUndo={undo ? () => (undo.kind === 'goal' ? restoreGoalMut.mutate(undo.item) : undo.kind === 'toggleMs' ? toggleMsMut.mutate(undo.item) : restoreMsMut.mutate(undo.item)) : undefined}
      />

      {showForm ? (
        <section aria-label="New goal" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New goal</h2>
          <GoalEditor
            projects={projects}
            submitLabel="Create goal"
            isPending={createMut.isPending}
            onSubmit={(values, progress) => createMut.mutate({ values, progress })}
          />
        </section>
      ) : null}

      {goalsQuery.isLoading ? (
        <LoadingState label="Loading goals" />
      ) : goalsQuery.isError ? (
        <ErrorState message={errorMessage(goalsQuery.error)} onRetry={() => void goalsQuery.refetch()} />
      ) : goals.length === 0 ? (
        <EmptyState
          title="No goals yet"
          message="Set one measurable goal and break it into milestones."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New goal
            </button>
          }
        />
      ) : (
        <ListDetail
          hasSelection={Boolean(selected)}
          onBack={() => setSelectedId(null)}
          backLabel="Back to goals"
          list={<ItemList items={goals} timezone={tz} selectedId={selectedId} onSelect={(i) => setSelectedId(i.id)} label="Goals" />}
          detail={selected ? (
            <section aria-label="Goal details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled goal)'}</h2>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-500">
                  {!isDefaultStatus(selected) ? <span className={badgeCls}>{selected.status ?? 'active'}</span> : null}
                  {selected.dueDate ? <span className={badgeCls}>Target {selected.dueDate}</span> : null}
                </div>
              </div>

              <div>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-medium text-zinc-800 dark:text-zinc-100">Progress</span>
                  <span className="text-zinc-500 dark:text-zinc-400">
                    {milestones.length > 0 ? `${doneMs} of ${milestones.length} milestones done · ` : ''}
                    {progress}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Goal progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  className="mt-2 h-3 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
                >
                  <div className="h-full bg-amber-600" style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} />
                </div>
              </div>

              <section aria-label="Milestones">
                <h3 className={sectionHeadingCls}>Milestones</h3>
                {milestonesQuery.isLoading ? (
                  <p className="mt-1 text-sm text-zinc-500">Loading milestones…</p>
                ) : milestones.length ? (
                  <ul className="mt-2 space-y-2">
                    {milestones.map((m) => (
                      <li key={m.id} className="flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                        <input
                          type="checkbox"
                          className="h-5 w-5 shrink-0 accent-amber-700"
                          checked={isAchieved(m.status)}
                          onChange={() => toggleMsMut.mutate(m)}
                          aria-label={`${isAchieved(m.status) ? 'Reopen' : 'Complete'} milestone ${m.title}`}
                        />
                        <span className={`min-w-0 flex-1 truncate ${isAchieved(m.status) ? 'text-zinc-500 line-through dark:text-zinc-400' : ''}`}>
                          {m.title || '(untitled milestone)'}
                        </span>
                        {m.dueDate ? <span className="shrink-0 text-xs text-zinc-500">{m.dueDate}</span> : null}
                        <button type="button" className={`${btnGhost} shrink-0 px-2 py-1 text-xs`} onClick={() => deleteMsMut.mutate(m)} aria-label={`Delete milestone ${m.title}`}>
                          Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No milestones yet.</p>
                )}
                <form onSubmit={submitMilestone} className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                  <div>
                    <label htmlFor="milestone-title" className={labelCls}>New milestone</label>
                    <input id="milestone-title" className={inputCls} value={msTitle} onChange={(e) => setMsTitle(e.target.value)} placeholder="Milestone title…" />
                  </div>
                  <div>
                    <label htmlFor="milestone-due" className={labelCls}>Due date</label>
                    <input id="milestone-due" type="date" className={inputCls} value={msDue} onChange={(e) => setMsDue(e.target.value)} />
                  </div>
                  <button type="submit" className={btnGhost} disabled={addMsMut.isPending || !msTitle.trim()}>
                    Add milestone
                  </button>
                </form>
              </section>

              <GoalEditor
                key={`${selected.id}-${selected.version}`}
                initialItem={selected}
                projects={projects}
                submitLabel="Save changes"
                isPending={patchMut.isPending}
                onSubmit={(values, progress) => patchMut.mutate({ values, progress })}
              />
              <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
                Delete goal
              </button>
              {workspaceId ? (
                <LinkManager wsId={workspaceId} itemId={selected.id} targets={targets} heading="Linked projects & tasks" onOpenItem={(i) => navigate(routeForItemObject(i))} />
              ) : null}
            </section>
          ) : null}
        />
      )}

      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        title="Delete this goal?"
        message={`“${selected?.title ?? ''}” will move to Trash. You can restore it from Trash.`}
        confirmLabel="Delete goal"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => selected && deleteMut.mutate(selected)}
      />
    </div>
  );
}

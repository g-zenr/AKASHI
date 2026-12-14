import { useMutation } from '@tanstack/react-query';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { ItemList } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, inputCls, labelCls } from '../components/ui';
import { isValidISODate } from '../lib/dates';
import { errorMessage, todayInTz } from '../lib/format';
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';

const STATUSES = ['planned', 'in_progress', 'paused', 'completed'];
const KINDS = ['course', 'book', 'skill', 'resource', 'other'];

function LearningEditor({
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
  onSubmit: (values: ItemFormValues, kind: string, progress: number) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const [kind, setKind] = useState(typeof initialItem?.data.kind === 'string' ? initialItem.data.kind : 'course');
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
    onSubmit(values, kind, progress);
  };
  return (
    <ItemForm
      initialItem={initialItem ?? undefined}
      defaultStatus="planned"
      statuses={STATUSES}
      projects={projects}
      submitLabel={submitLabel}
      isPending={isPending}
      onSubmit={submit}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-kind`} className={labelCls}>Kind</label>
          <select id={`${uid}-kind`} className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-progress`} className={labelCls}>Progress (%)</label>
          <input id={`${uid}-progress`} type="number" min={0} max={100} step={1} className={inputCls} value={progressText} onChange={(e) => setProgressText(e.target.value)} />
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : null}
    </ItemForm>
  );
}

export default function Learning() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const today = todayInTz(tz);
  const [params] = useSearchParams();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sessTitle, setSessTitle] = useState('');
  const [sessDate, setSessDate] = useState(today);
  const [sessMinutes, setSessMinutes] = useState('');
  const [sessError, setSessError] = useState<string | null>(null);

  const learningQuery = useItems(workspaceId, 'learning', { limit: 100 });
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const notesQuery = useItems(workspaceId, 'notes', { limit: 100 });
  const sessionsQuery = useItems(workspaceId, 'sessions', selectedId ? { parentId: selectedId, limit: 100 } : { limit: 1 });
  const items = learningQuery.data?.items ?? [];
  const selected = items.find((i) => i.id === selectedId) ?? null;
  const sessions = sessionsQuery.data?.items ?? [];
  const totalMinutes = sessions.reduce((sum, s) => sum + (typeof s.data.minutes === 'number' ? s.data.minutes : 0), 0);
  const progress = typeof selected?.data.progress === 'number' ? selected.data.progress : 0;
  const projects = (projectsQuery.data?.items ?? []).map((p) => ({ id: p.id, name: p.title || p.id }));
  const targets = useMemo(
    () => [...(notesQuery.data?.items ?? []), ...(projectsQuery.data?.items ?? [])],
    [notesQuery.data, projectsQuery.data],
  );

  const refresh = () => {
    if (workspaceId) {
      invalidate(workspaceId, 'learning');
      invalidate(workspaceId, 'sessions');
    }
  };

  const createMut = useMutation({
    mutationFn: ({ values, kind, progress: p }: { values: ItemFormValues; kind: string; progress: number }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'learning', {
        title: values.title,
        body: values.body,
        status: values.status,
        priority: values.priority || null,
        pinned: values.pinned,
        projectId: values.projectId || null,
        tags: values.tags,
        data: { kind, progress: p },
      });
    },
    onSuccess: (created) => {
      refresh();
      setShowForm(false);
      setSelectedId(created.id);
      setMessage(`Learning item “${created.title}” created.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: ({ values, kind, progress: p }: { values: ItemFormValues; kind: string; progress: number }) => {
      if (!workspaceId || !selected) throw new Error('No learning item selected');
      return api.patchItem(workspaceId, 'learning', selected.id, {
        title: values.title,
        body: values.body,
        status: values.status,
        priority: values.priority || null,
        pinned: values.pinned,
        projectId: values.projectId || null,
        tags: values.tags,
        data: { ...selected.data, kind, progress: p },
        version: selected.version,
      });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'learning', updated);
      setMessage(`Saved “${updated.title}”.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const addSessionMut = useMutation({
    mutationFn: (minutes: number) => {
      if (!workspaceId || !selected) throw new Error('No learning item selected');
      return api.createItem(workspaceId, 'sessions', {
        title: sessTitle.trim(),
        status: 'completed',
        parentId: selected.id,
        startDate: sessDate,
        data: { minutes },
      });
    },
    onSuccess: (created) => {
      setSessTitle('');
      setSessMinutes('');
      setSessError(null);
      setMessage(`Session “${created.title}” recorded (${String(created.data.minutes)} minutes).`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteSessionMut = useMutation({
    mutationFn: (s: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'sessions', s.id, s.version);
    },
    onSuccess: (_r, s) => {
      setMessage(`Session “${s.title}” deleted.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'learning', item.id, item.version);
    },
    onSuccess: (_r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      refresh();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const submitSession = (e: FormEvent) => {
    e.preventDefault();
    const minutes = Number(sessMinutes);
    if (!/^\d+$/.test(sessMinutes.trim()) || !Number.isInteger(minutes) || minutes < 0) {
      setSessError('Minutes must be a whole number of 0 or more.');
      return;
    }
    if (!isValidISODate(sessDate)) {
      setSessError('Choose a valid session date.');
      return;
    }
    setSessError(null);
    addSessionMut.mutate(minutes);
  };

  if (!workspaceId && !learningQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Learning"
        description="Skills and resources with study sessions. Totals are exact minute counts from your sessions."
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New learning item'}
          </button>
        }
      />
      {message ? (
        <p role="status" className="mb-4 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {message}
        </p>
      ) : null}

      {showForm ? (
        <section aria-label="New learning item" className={`${cardCls} mb-5 p-4`}>
          <h2 className="mb-3 font-semibold">New learning item</h2>
          <LearningEditor
            projects={projects}
            submitLabel="Create item"
            isPending={createMut.isPending}
            onSubmit={(values, kind, progress) => createMut.mutate({ values, kind, progress })}
          />
        </section>
      ) : null}

      {learningQuery.isLoading ? (
        <LoadingState label="Loading learning items" />
      ) : learningQuery.isError ? (
        <ErrorState message={errorMessage(learningQuery.error)} onRetry={() => void learningQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="Nothing you are learning yet"
          message="Add a course, book, or skill, then log study sessions against it."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New learning item
            </button>
          }
        />
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,460px)]">
          <ItemList items={items} timezone={tz} selectedId={selectedId} onSelect={(i) => setSelectedId(i.id)} label="Learning items" />
          {selected ? (
            <section aria-label="Learning details" className={`${cardCls} space-y-5 p-4`}>
              <div>
                <h2 className="font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled item)'}</h2>
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-zinc-500">
                  <span className={badgeCls}>{selected.status ?? 'planned'}</span>
                  <span className={badgeCls}>{String(selected.data.kind ?? 'course')}</span>
                  <span className={badgeCls}>{progress}% complete</span>
                  <span className={badgeCls}>{totalMinutes} minutes studied</span>
                </div>
              </div>

              <div
                role="progressbar"
                aria-label="Learning progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
                className="h-3 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
              >
                <div className="h-full bg-amber-600" style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} />
              </div>

              <section aria-label="Study sessions">
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-50">
                  Sessions <span className="text-sm font-normal text-zinc-500">({totalMinutes} minutes total)</span>
                </h3>
                {sessionsQuery.isLoading ? (
                  <p className="mt-1 text-sm text-zinc-500">Loading sessions…</p>
                ) : sessions.length ? (
                  <ul className="mt-2 space-y-1.5">
                    {sessions.map((s) => (
                      <li key={s.id} className="flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{s.title || '(untitled session)'}</span>
                          <span className="text-xs text-zinc-500">
                            {s.startDate ?? ''} · {typeof s.data.minutes === 'number' ? `${s.data.minutes} minutes` : '0 minutes'}
                          </span>
                        </span>
                        <button type="button" className={`${btnGhost} shrink-0 px-2 py-1 text-xs`} onClick={() => deleteSessionMut.mutate(s)} aria-label={`Delete session ${s.title}`}>
                          Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No sessions yet. Log your first one below.</p>
                )}
                <form onSubmit={submitSession} className="mt-3 space-y-2">
                  <div>
                    <label htmlFor="session-title" className={labelCls}>Session title</label>
                    <input id="session-title" required className={inputCls} value={sessTitle} onChange={(e) => setSessTitle(e.target.value)} placeholder="What did you study?" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="session-date" className={labelCls}>Date</label>
                      <input id="session-date" type="date" required className={inputCls} value={sessDate} onChange={(e) => setSessDate(e.target.value)} />
                    </div>
                    <div>
                      <label htmlFor="session-minutes" className={labelCls}>Minutes</label>
                      <input id="session-minutes" required className={inputCls} value={sessMinutes} onChange={(e) => setSessMinutes(e.target.value)} placeholder="45" inputMode="numeric" />
                    </div>
                  </div>
                  {sessError ? (
                    <p role="alert" className="text-sm text-red-600 dark:text-red-400">{sessError}</p>
                  ) : null}
                  <button type="submit" className={btnGhost} disabled={addSessionMut.isPending}>
                    {addSessionMut.isPending ? 'Recording…' : 'Record session'}
                  </button>
                </form>
              </section>

              <LearningEditor
                key={`${selected.id}-${selected.version}`}
                initialItem={selected}
                projects={projects}
                submitLabel="Save changes"
                isPending={patchMut.isPending}
                onSubmit={(values, kind, progress) => patchMut.mutate({ values, kind, progress })}
              />
              <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
                Delete item
              </button>
              {workspaceId ? (
                <LinkManager wsId={workspaceId} itemId={selected.id} targets={targets} heading="Linked notes & projects" onOpenItem={() => undefined} />
              ) : null}
            </section>
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">Select an item to log study sessions and see totals.</p>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        title="Delete this learning item?"
        message={`“${selected?.title ?? ''}” will move to Trash. You can restore it from Trash.`}
        confirmLabel="Delete item"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => selected && deleteMut.mutate(selected)}
      />
    </div>
  );
}

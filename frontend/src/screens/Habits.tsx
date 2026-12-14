import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { qk, useHabitLogs, useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { HabitLogsData, Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { ItemList, isDefaultStatus } from '../components/ItemList';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast } from '../components/States';
import { badgeCls, btnDanger, btnPrimary, cardCls, inputCls, labelCls, sectionHeadingCls } from '../components/ui';
import { addDaysISO } from '../lib/dates';
import { errorMessage, todayInTz } from '../lib/format';
import { computeStreaks } from '../lib/habits';
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';

function HabitEditor({
  initialItem,
  submitLabel,
  isPending,
  onSubmit,
}: {
  initialItem?: Item | null;
  submitLabel: string;
  isPending?: boolean;
  onSubmit: (values: ItemFormValues, frequency: string) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const [frequency, setFrequency] = useState(
    typeof initialItem?.data.frequency === 'string' ? initialItem.data.frequency : 'daily',
  );
  return (
    <ItemForm
      initialItem={initialItem ?? undefined}
      defaultStatus="active"
      statuses={['active', 'paused']}
      showBody
      submitLabel={submitLabel}
      isPending={isPending}
      onSubmit={(v) => onSubmit(v, frequency)}
    >
      <div>
        <label htmlFor={`${uid}-frequency`} className={labelCls}>Schedule</label>
        <select id={`${uid}-frequency`} className={inputCls} value={frequency} onChange={(e) => setFrequency(e.target.value)}>
          <option value="daily">Every day</option>
          <option value="weekdays">Weekdays</option>
          <option value="weekends">Weekends</option>
          <option value="weekly">Once a week</option>
        </select>
      </div>
    </ItemForm>
  );
}

export default function Habits() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const today = todayInTz(tz);
  const [params] = useSearchParams();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<Item | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const habitsQuery = useItems(workspaceId, 'habits', { limit: 100 });
  const habits = habitsQuery.data?.items ?? [];
  const selected = habits.find((h) => h.id === selectedId) ?? null;

  const logsFrom = useMemo(() => addDaysISO(today, -365), [today]);
  const logsQuery = useHabitLogs(workspaceId, selected?.id ?? null, logsFrom, today);
  const logs = useMemo(() => logsQuery.data?.logs ?? [], [logsQuery.data]);
  const logByDate = useMemo(() => new Map(logs.map((l) => [l.date, l.state] as const)), [logs]);
  const streaks = useMemo(() => {
    if (logsQuery.data && (logsQuery.data.streak !== null || logsQuery.data.longestStreak !== null)) {
      return { streak: logsQuery.data.streak ?? 0, longestStreak: logsQuery.data.longestStreak ?? 0 };
    }
    return computeStreaks(logs, today);
  }, [logsQuery.data, logs, today]);

  const last14 = useMemo(() => {
    const days: string[] = [];
    for (let i = 13; i >= 0; i--) days.push(addDaysISO(today, -i));
    return days;
  }, [today]);

  const applyLogs = (data: HabitLogsData) => {
    if (workspaceId && selected) {
      qc.setQueryData(qk.habitLogs(workspaceId, selected.id, logsFrom, today), data);
    }
  };

  const createMut = useMutation({
    mutationFn: ({ values, frequency }: { values: ItemFormValues; frequency: string }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'habits', {
        title: values.title,
        body: values.body,
        status: values.status,
        pinned: values.pinned,
        tags: values.tags,
        data: { frequency },
      });
    },
    onSuccess: (created) => {
      if (workspaceId) invalidate(workspaceId, 'habits');
      setShowForm(false);
      setSelectedId(created.id);
      setMessage(`Habit “${created.title}” created.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: ({ values, frequency }: { values: ItemFormValues; frequency: string }) => {
      if (!workspaceId || !selected) throw new Error('No habit selected');
      return api.patchItem(workspaceId, 'habits', selected.id, {
        title: values.title,
        body: values.body,
        status: values.status,
        pinned: values.pinned,
        tags: values.tags,
        data: { ...selected.data, frequency },
        version: selected.version,
      });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'habits', updated);
      setMessage(`Saved “${updated.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'habits');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const logMut = useMutation({
    mutationFn: async ({ date, next }: { date: string; next: 'done' | 'skip' | 'clear' }) => {
      if (!workspaceId || !selected) throw new Error('No habit selected');
      return next === 'clear'
        ? api.deleteHabitLog(workspaceId, selected.id, date)
        : api.putHabitLog(workspaceId, selected.id, date, next);
    },
    onSuccess: (data, vars) => {
      applyLogs(data);
      setMessage(
        vars.next === 'clear'
          ? `Cleared ${vars.date}.`
          : vars.next === 'done'
            ? `Marked done on ${vars.date}.`
            : `Marked skip on ${vars.date}. A skip neither breaks nor extends your streak.`,
      );
      void qc.invalidateQueries({ queryKey: qk.habitLogs(workspaceId ?? '', selected?.id ?? '', logsFrom, today) });
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'habits', item.id, item.version);
    },
    onSuccess: (r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setUndoItem(r);
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      if (workspaceId) invalidate(workspaceId, 'habits');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'habits', item.id, item.version);
    },
    onSuccess: (restored) => {
      setUndoItem(null);
      setMessage(`Restored “${restored.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'habits');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const cycleDay = (date: string) => {
    const current = logByDate.get(date);
    const next = current === undefined ? 'done' : current === 'done' ? 'skip' : 'clear';
    logMut.mutate({ date, next });
  };

  if (!workspaceId && !habitsQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Habits"
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New habit'}
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoItem(null); }}
        onUndo={undoItem ? () => restoreMut.mutate(undoItem) : undefined}
      />

      {showForm ? (
        <section aria-label="New habit" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New habit</h2>
          <HabitEditor
            submitLabel="Create habit"
            isPending={createMut.isPending}
            onSubmit={(values, frequency) => createMut.mutate({ values, frequency })}
          />
        </section>
      ) : null}

      {habitsQuery.isLoading ? (
        <LoadingState label="Loading habits" />
      ) : habitsQuery.isError ? (
        <ErrorState message={errorMessage(habitsQuery.error)} onRetry={() => void habitsQuery.refetch()} />
      ) : habits.length === 0 ? (
        <EmptyState
          title="No habits yet"
          message="Start small: one daily habit you can actually log."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New habit
            </button>
          }
        />
      ) : (
        <ListDetail
          hasSelection={Boolean(selected)}
          onBack={() => setSelectedId(null)}
          backLabel="Back to habits"
          list={<ItemList items={habits} timezone={tz} selectedId={selectedId} onSelect={(i) => setSelectedId(i.id)} label="Habits" />}
          detail={selected ? (
            <section aria-label="Habit details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled habit)'}</h2>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-500">
                  {!isDefaultStatus(selected) ? <span className={badgeCls}>{selected.status ?? 'active'}</span> : null}
                  <span className={badgeCls}>Schedule: {String(selected.data.frequency ?? 'daily')}</span>
                </div>
              </div>

              {logsQuery.isLoading ? (
                <LoadingState label="Loading habit history" />
              ) : logsQuery.isError ? (
                <ErrorState message={errorMessage(logsQuery.error)} onRetry={() => void logsQuery.refetch()} />
              ) : (
                <>
                  <div className="flex flex-wrap gap-4 text-sm text-zinc-700 dark:text-zinc-200">
                    <p>
                      Current streak: <span className="font-semibold">{streaks.streak}</span>{' '}
                      {streaks.streak === 1 ? 'day' : 'days'}
                    </p>
                    <p>
                      Longest streak: <span className="font-semibold">{streaks.longestStreak}</span>{' '}
                      {streaks.longestStreak === 1 ? 'day' : 'days'}
                    </p>
                  </div>

                  <div>
                    <h3 className={`${sectionHeadingCls} mb-2`}>Last 14 days</h3>
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Last 14 days">
                      {last14.map((date) => {
                        const state = logByDate.get(date);
                        const label =
                          state === 'done'
                            ? `${date}, done. Activate to mark skip.`
                            : state === 'skip'
                              ? `${date}, skipped. Activate to clear.`
                              : `${date}, not logged. Activate to mark done.`;
                        return (
                          <button
                            key={date}
                            type="button"
                            aria-label={label}
                            aria-pressed={state === 'done'}
                            title={label}
                            disabled={logMut.isPending}
                            onClick={() => cycleDay(date)}
                            className={`h-11 w-11 rounded-md border text-xs font-medium ${
                              state === 'done'
                                ? 'border-amber-700 bg-amber-700 text-white dark:border-amber-500 dark:bg-amber-600'
                                : state === 'skip'
                                  ? 'border-dashed border-zinc-400 bg-zinc-100 text-zinc-600 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
                                  : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
                            } ${date === today ? 'ring-2 ring-zinc-900 dark:ring-zinc-100' : ''}`}
                          >
                            {date.slice(8)}
                            <span className="sr-only">{state === 'done' ? 'done' : state === 'skip' ? 'skip' : ''}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <h3 className={`${sectionHeadingCls} mb-2`}>History</h3>
                    {logs.length === 0 ? (
                      <p className="text-sm text-zinc-500 dark:text-zinc-400">No days logged yet.</p>
                    ) : (
                      <ul className="space-y-1 text-sm text-zinc-600 dark:text-zinc-300">
                        {[...logs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30).map((l) => (
                          <li key={l.date} className="flex justify-between border-b border-zinc-100 py-1 dark:border-zinc-800">
                            <span>{l.date}</span>
                            <span className="font-medium capitalize">{l.state === 'done' ? 'Done' : 'Skip'}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}

              <HabitEditor
                key={`${selected.id}-${selected.version}`}
                initialItem={selected}
                submitLabel="Save changes"
                isPending={patchMut.isPending}
                onSubmit={(values, frequency) => patchMut.mutate({ values, frequency })}
              />
              <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
                Delete habit
              </button>
            </section>
          ) : null}
        />
      )}

      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        title="Delete this habit?"
        message={`“${selected?.title ?? ''}” will move to Trash. You can restore it from Trash.`}
        confirmLabel="Delete habit"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => selected && deleteMut.mutate(selected)}
      />
    </div>
  );
}

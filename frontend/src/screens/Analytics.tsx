import { Suspense, lazy, useMemo, useState, type FormEvent } from 'react';
import { useAnalytics } from '../api/hooks';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { btnPrimary, cardCls, inputCls, labelCls } from '../components/ui';
import { addDaysISO, isValidISODate, rangeDayCount } from '../lib/dates';
import { errorMessage, todayInTz } from '../lib/format';
import { formatMinor } from '../lib/money';
import { useWorkspace } from '../workspace/WorkspaceContext';

const AnalyticsChart = lazy(() => import('./AnalyticsChart'));

export default function Analytics() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const today = todayInTz(tz);
  const [range, setRange] = useState(() => ({ from: addDaysISO(today, -29), to: today }));
  const [draftFrom, setDraftFrom] = useState(range.from);
  const [draftTo, setDraftTo] = useState(range.to);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const analyticsQuery = useAnalytics(workspaceId, range.from, range.to);
  const data = analyticsQuery.data;
  const hasActivity = useMemo(
    () => Boolean(data && (data.tasks.created > 0 || data.tasks.completed > 0 || data.journalDays > 0 || data.learningMinutes > 0)),
    [data],
  );

  const applyRange = (e: FormEvent) => {
    e.preventDefault();
    if (!isValidISODate(draftFrom) || !isValidISODate(draftTo)) {
      setRangeError('Choose valid start and end dates.');
      return;
    }
    if (draftFrom > draftTo) {
      setRangeError('The start date must be on or before the end date.');
      return;
    }
    if (rangeDayCount(draftFrom, draftTo) > 366) {
      setRangeError('Choose a range of at most 366 days.');
      return;
    }
    setRangeError(null);
    setRange({ from: draftFrom, to: draftTo });
  };

  if (!workspaceId && !analyticsQuery.isLoading) return <NoWorkspaceState />;

  const rate = data?.tasks.completionRate;
  const stats: { label: string; value: string; hint?: string }[] = data
    ? [
        { label: 'Tasks created', value: String(data.tasks.created) },
        { label: 'Tasks completed', value: String(data.tasks.completed) },
        {
          label: 'Completion rate',
          value: rate == null ? '—' : `${Math.round(rate * 100)}%`,
          hint: rate == null ? 'No tasks were created in this range, so there is no rate to calculate.' : 'Completed ÷ created in range.',
        },
        { label: 'Journal days', value: String(data.journalDays) },
        { label: 'Habit check-ins', value: `${data.habits.done} done`, hint: `${data.habits.skipped} skipped` },
        { label: 'Learning minutes', value: String(data.learningMinutes) },
      ]
    : [];

  return (
    <div>
      <PageHeader
        title="Analytics"
        description={`Deterministic summaries from your actual records for ${range.from} to ${range.to} (${tz}). No predictions, no AI.`}
      />

      <form onSubmit={applyRange} className="mb-5 flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="analytics-from" className={labelCls}>From</label>
          <input id="analytics-from" type="date" className={inputCls} value={draftFrom} onChange={(e) => setDraftFrom(e.target.value)} />
        </div>
        <div>
          <label htmlFor="analytics-to" className={labelCls}>To</label>
          <input id="analytics-to" type="date" className={inputCls} value={draftTo} onChange={(e) => setDraftTo(e.target.value)} />
        </div>
        <button type="submit" className={btnPrimary}>Apply range</button>
      </form>
      {rangeError ? (
        <p role="alert" className="mb-4 text-sm text-red-600 dark:text-red-400">{rangeError}</p>
      ) : null}

      {analyticsQuery.isLoading ? (
        <LoadingState label="Loading analytics" />
      ) : analyticsQuery.isError ? (
        <ErrorState message={errorMessage(analyticsQuery.error)} onRetry={() => void analyticsQuery.refetch()} />
      ) : data ? (
        <div className="space-y-5">
          {!hasActivity ? (
            <EmptyState
              title="No activity in this range"
              message="Nothing was created or completed on these dates. Widen the range — the tables below show the exact zeroes rather than hiding them."
            />
          ) : null}

          <section aria-label="Summary statistics" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {stats.map((s) => (
              <div key={s.label} className={`${cardCls} p-4`}>
                <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">{s.label}</p>
                <p className="mt-1 text-2xl font-semibold text-zinc-950 dark:text-zinc-50">{s.value}</p>
                {s.hint ? <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{s.hint}</p> : null}
              </div>
            ))}
          </section>

          <section aria-label="Tasks per day chart" className={`${cardCls} p-4`}>
            <h2 className="mb-1 font-semibold">Tasks created and completed per day</h2>
            <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">
              Completion rate is completed ÷ created in range{rate === null ? ' (undefined — click Apply with a range that includes created tasks)' : ''}. The table below is the accessible equivalent of this chart.
            </p>
            <Suspense fallback={<LoadingState label="Loading chart" />}>
              <AnalyticsChart data={data.tasks.byDay} />
            </Suspense>
          </section>

          <section aria-label="Tasks per day table" className={`${cardCls} p-0`}>
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be keyboard-focusable */}
            <div role="region" aria-label="Tasks per day table, scrollable" tabIndex={0} className="max-h-80 overflow-auto">
            <table className="w-full text-left text-sm">
              <caption className="px-4 pt-3 text-left font-semibold">Tasks per day (table equivalent of the chart)</caption>
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                  <th scope="col" className="px-4 py-2">Date</th>
                  <th scope="col" className="px-4 py-2">Created</th>
                  <th scope="col" className="px-4 py-2">Completed</th>
                </tr>
              </thead>
              <tbody>
                {data.tasks.byDay.map((d) => (
                  <tr key={d.date} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800">
                    <th scope="row" className="px-4 py-1.5 font-normal">{d.date}</th>
                    <td className="px-4 py-1.5">{d.created}</td>
                    <td className="px-4 py-1.5">{d.completed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>

          <section aria-label="Expenses by currency" className={`${cardCls} p-0`}>
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be keyboard-focusable */}
            <div role="region" aria-label="Expenses by currency, scrollable" tabIndex={0} className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="px-4 pt-3 text-left font-semibold">Expenses by currency in range</caption>
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                  <th scope="col" className="px-4 py-2">Currency</th>
                  <th scope="col" className="px-4 py-2">Income</th>
                  <th scope="col" className="px-4 py-2">Expenses</th>
                  <th scope="col" className="px-4 py-2">Net</th>
                </tr>
              </thead>
              <tbody>
                {data.expenses.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-3 text-zinc-500 dark:text-zinc-400">No income or expenses in this range.</td>
                  </tr>
                ) : (
                  data.expenses.map((e) => (
                    <tr key={e.currency} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800">
                      <th scope="row" className="px-4 py-2 font-medium">{e.currency}</th>
                      <td className="px-4 py-2">{formatMinor(e.incomeMinor, e.currency)}</td>
                      <td className="px-4 py-2">{formatMinor(e.expenseMinor, e.currency)}</td>
                      <td className="px-4 py-2 font-medium">{formatMinor(e.incomeMinor - e.expenseMinor, e.currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            </div>
          </section>

          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Habits in range: {data.habits.done} done, {data.habits.skipped} skipped. Journal days: {data.journalDays}. Learning minutes: {data.learningMinutes}.
          </p>
        </div>
      ) : null}
    </div>
  );
}

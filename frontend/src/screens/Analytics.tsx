import { Suspense, lazy, useMemo, useState, type FormEvent } from 'react';
import { useAnalytics } from '../api/hooks';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader, ToolbarField } from '../components/States';
import { btnPrimary, cardCls, inputCls, sectionHeadingCls } from '../components/ui';
import { addDaysISO, isValidISODate, rangeDayCount } from '../lib/dates';
import { errorMessage, todayInTz } from '../lib/format';
import { formatMinor } from '../lib/money';
import { useLocale } from '../locale/LocaleContext';
import { useWorkspace } from '../workspace/WorkspaceContext';

const AnalyticsChart = lazy(() => import('./AnalyticsChart'));

export default function Analytics() {
  const locale = useLocale();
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
  const num = (n: number) => new Intl.NumberFormat(locale).format(n);
  const stats: { label: string; value: string; hint?: string }[] = data
    ? [
        { label: 'Tasks created', value: num(data.tasks.created) },
        { label: 'Tasks completed', value: num(data.tasks.completed) },
        {
          label: 'Completion rate',
          value: rate == null ? '—' : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(rate),
          hint: rate == null ? 'No tasks were created in this range.' : 'Completed ÷ created in range.',
        },
        { label: 'Journal days', value: num(data.journalDays) },
        { label: 'Habit check-ins', value: `${num(data.habits.done)} done`, hint: `${num(data.habits.skipped)} skipped` },
        { label: 'Learning minutes', value: num(data.learningMinutes) },
      ]
    : [];

  return (
    <div>
      <PageHeader title="Analytics" />

      <form onSubmit={applyRange} className="mb-4 flex flex-wrap items-center gap-2">
        <ToolbarField label="From" htmlFor="analytics-from">
          <input id="analytics-from" type="date" className={inputCls} value={draftFrom} onChange={(e) => setDraftFrom(e.target.value)} />
        </ToolbarField>
        <ToolbarField label="To" htmlFor="analytics-to">
          <input id="analytics-to" type="date" className={inputCls} value={draftTo} onChange={(e) => setDraftTo(e.target.value)} />
        </ToolbarField>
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
        <div className="space-y-4">
          {!hasActivity ? (
            <EmptyState
              title="No activity in this range"
              message="Nothing was created or completed on these dates."
            />
          ) : null}

          <section aria-label="Summary statistics" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {stats.map((s) => (
              <div key={s.label} className={`${cardCls} p-3`}>
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{s.label}</p>
                <p className="mt-1 text-xl leading-6 font-semibold text-zinc-950 dark:text-zinc-50">{s.value}</p>
                {s.hint ? <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{s.hint}</p> : null}
              </div>
            ))}
          </section>

          <section aria-label="Tasks per day chart" className={`${cardCls} p-3`}>
            <h2 className={`${sectionHeadingCls} mb-2`}>Tasks created and completed per day</h2>
            <Suspense fallback={<LoadingState label="Loading chart" />}>
              <AnalyticsChart data={data.tasks.byDay} />
            </Suspense>
          </section>

          <section aria-label="Tasks per day table" className={`${cardCls} p-0`}>
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be keyboard-focusable */}
            <div role="region" aria-label="Tasks per day table, scrollable" tabIndex={0} className="max-h-80 overflow-auto">
            <table className="w-full text-left text-sm">
              <caption className="px-3 pt-3 text-left text-[13px] font-semibold">Tasks per day (table equivalent of the chart)</caption>
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                  <th scope="col" className="px-3 py-2">Date</th>
                  <th scope="col" className="px-3 py-2 text-right">Created</th>
                  <th scope="col" className="px-3 py-2 text-right">Completed</th>
                </tr>
              </thead>
              <tbody>
                {data.tasks.byDay.map((d) => (
                  <tr key={d.date} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800">
                    <th scope="row" className="px-3 py-1 font-normal">{d.date}</th>
                    <td className="px-3 py-1 text-right tabular-nums">{d.created}</td>
                    <td className="px-3 py-1 text-right tabular-nums">{d.completed}</td>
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
              <caption className="px-3 pt-3 text-left text-[13px] font-semibold">Expenses by currency in range</caption>
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                  <th scope="col" className="px-3 py-2">Currency</th>
                  <th scope="col" className="px-3 py-2 text-right">Income</th>
                  <th scope="col" className="px-3 py-2 text-right">Expenses</th>
                  <th scope="col" className="px-3 py-2 text-right">Net</th>
                </tr>
              </thead>
              <tbody>
                {data.expenses.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-3 text-zinc-500 dark:text-zinc-400">No income or expenses in this range.</td>
                  </tr>
                ) : (
                  data.expenses.map((e) => (
                    <tr key={e.currency} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800">
                      <th scope="row" className="px-3 py-2 font-medium">{e.currency}</th>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMinor(e.incomeMinor, e.currency, locale)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMinor(e.expenseMinor, e.currency, locale)}</td>
                      <td className="px-3 py-2 font-medium">{formatMinor(e.incomeMinor - e.expenseMinor, e.currency, locale)}</td>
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

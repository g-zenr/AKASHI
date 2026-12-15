import { useMutation } from '@tanstack/react-query';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item, ItemInput } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar, ToolbarField } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, inputCls, labelCls, listCls, sectionHeadingCls } from '../components/ui';
import { downloadText } from '../lib/csv';
import { isValidISODate, monthRange } from '../lib/dates';
import { errorMessage, todayInTz } from '../lib/format';
import { formatMinor, minorToDecimalString, parseAmountToMinor } from '../lib/money';
import { useSelectedId } from '../lib/useSelectedId';
import { useLocale } from '../locale/LocaleContext';
import { useWorkspace } from '../workspace/WorkspaceContext';

const CURRENCIES = ['PHP', 'USD', 'EUR', 'JPY', 'SGD', 'GBP', 'AUD', 'KRW', 'KWD'];

interface ExpenseValues {
  title: string;
  kind: 'income' | 'expense';
  category: string;
  amountText: string;
  currency: string;
  date: string;
  notes: string;
  tags: string[];
}

function ExpenseForm({
  initialItem,
  defaultDate,
  defaultCurrency,
  categories,
  submitLabel,
  isPending,
  onSubmit,
}: {
  initialItem?: Item | null;
  defaultDate: string;
  defaultCurrency: string;
  categories: string[];
  submitLabel: string;
  isPending?: boolean;
  onSubmit: (values: ExpenseValues, amountMinor: number) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const [title, setTitle] = useState(initialItem?.title ?? '');
  const [kind, setKind] = useState<'income' | 'expense'>(initialItem?.data.kind === 'income' ? 'income' : 'expense');
  const [category, setCategory] = useState(typeof initialItem?.data.category === 'string' ? initialItem.data.category : '');
  const [amountText, setAmountText] = useState(
    initialItem && initialItem.amountMinor !== null
      ? minorToDecimalString(initialItem.amountMinor, initialItem.currency ?? defaultCurrency).replace(/,/g, '')
      : '',
  );
  const [currency, setCurrency] = useState(initialItem?.currency ?? defaultCurrency);
  const [date, setDate] = useState(initialItem?.startDate ?? defaultDate);
  const [notes, setNotes] = useState(initialItem?.body ?? '');
  const [tagsText, setTagsText] = useState((initialItem?.tags ?? []).join(', '));
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseAmountToMinor(amountText, currency);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    if (!isValidISODate(date)) {
      setError('Choose a valid date.');
      return;
    }
    if (!category.trim()) {
      setError('Choose or enter a category.');
      return;
    }
    setError(null);
    onSubmit(
      {
        title: title.trim(),
        kind,
        category: category.trim(),
        amountText,
        currency: currency.toUpperCase(),
        date,
        notes,
        tags: tagsText.split(',').map((t) => t.trim()).filter(Boolean),
      },
      parsed.minor,
    );
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <label htmlFor={`${uid}-title`} className={labelCls}>Title</label>
        <input id={`${uid}-title`} required className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Groceries, salary, book…" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${uid}-kind`} className={labelCls}>Type</label>
          <select id={`${uid}-kind`} className={inputCls} value={kind} onChange={(e) => setKind(e.target.value === 'income' ? 'income' : 'expense')}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${uid}-category`} className={labelCls}>Category</label>
          <input
            id={`${uid}-category`}
            className={inputCls}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            list={`${uid}-categories`}
            placeholder="Food"
          />
          <datalist id={`${uid}-categories`}>
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${uid}-amount`} className={labelCls}>Amount</label>
          <input
            id={`${uid}-amount`}
            className={inputCls}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            placeholder="1,250.50"
            inputMode="decimal"
          />
        </div>
        <div>
          <label htmlFor={`${uid}-currency`} className={labelCls}>Currency</label>
          <select id={`${uid}-currency`} className={inputCls} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {Array.from(new Set([currency, ...CURRENCIES])).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label htmlFor={`${uid}-date`} className={labelCls}>Date</label>
        <input id={`${uid}-date`} type="date" required className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <div>
        <label htmlFor={`${uid}-notes`} className={labelCls}>Notes (optional)</label>
        <textarea id={`${uid}-notes`} className={inputCls} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div>
        <label htmlFor={`${uid}-tags`} className={labelCls}>Tags (comma separated)</label>
        <input id={`${uid}-tags`} className={inputCls} value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="household, weekly" />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : null}
      <button type="submit" className={btnPrimary} disabled={isPending}>
        {isPending ? 'Saving…' : submitLabel}
      </button>
    </form>
  );
}

export default function Expenses() {
  const locale = useLocale();
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const today = todayInTz(tz);
  const defaultCurrency = workspace?.currency ?? 'PHP';
  const [params] = useSearchParams();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<Item | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [kindFilter, setKindFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState('');
  const [month, setMonth] = useState('');

  const listParams = useMemo(() => {
    if (!month || !isValidISODate(`${month}-01`)) return { limit: 100 };
    const { from, to } = monthRange(`${month}-01`);
    return { from, to, limit: 100 };
  }, [month]);
  const expensesQuery = useItems(workspaceId, 'expenses', listParams);
  const baseItems = useMemo(() => expensesQuery.data?.items ?? [], [expensesQuery.data]);
  const categories = useMemo(
    () => Array.from(new Set(baseItems.map((e) => (typeof e.data.category === 'string' ? e.data.category : '')))).filter(Boolean).sort(),
    [baseItems],
  );
  const filtered = baseItems.filter(
    (e) =>
      (!kindFilter || e.data.kind === kindFilter) &&
      (!categoryFilter || e.data.category === categoryFilter) &&
      (!currencyFilter || e.currency === currencyFilter),
  );
  const selected = baseItems.find((e) => e.id === selectedId) ?? null;

  const summaries = useMemo(() => {
    const map = new Map<string, { currency: string; incomeMinor: number; expenseMinor: number }>();
    for (const e of baseItems) {
      const cur = e.currency ?? defaultCurrency;
      const row = map.get(cur) ?? { currency: cur, incomeMinor: 0, expenseMinor: 0 };
      if (e.data.kind === 'income') row.incomeMinor += e.amountMinor ?? 0;
      else row.expenseMinor += e.amountMinor ?? 0;
      map.set(cur, row);
    }
    return Array.from(map.values()).sort((a, b) => a.currency.localeCompare(b.currency));
  }, [baseItems, defaultCurrency]);

  const toInput = (values: ExpenseValues, amountMinor: number): ItemInput => ({
    title: values.title,
    body: values.notes,
    status: 'recorded',
    startDate: values.date,
    amountMinor,
    currency: values.currency,
    tags: values.tags,
    data: { kind: values.kind, category: values.category },
  });

  const createMut = useMutation({
    mutationFn: ({ values, amountMinor }: { values: ExpenseValues; amountMinor: number }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'expenses', toInput(values, amountMinor));
    },
    onSuccess: (created) => {
      if (workspaceId) invalidate(workspaceId, 'expenses');
      setShowForm(false);
      setSelectedId(created.id);
      setMessage(`Saved ${created.data.kind === 'income' ? 'income' : 'expense'} “${created.title}” — ${formatMinor(created.amountMinor ?? 0, created.currency ?? defaultCurrency, locale)}.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: ({ values, amountMinor }: { values: ExpenseValues; amountMinor: number }) => {
      if (!workspaceId || !selected) throw new Error('No expense selected');
      return api.patchItem(workspaceId, 'expenses', selected.id, { ...toInput(values, amountMinor), version: selected.version });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'expenses', updated);
      setMessage(`Saved “${updated.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'expenses');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'expenses', item.id, item.version);
    },
    onSuccess: (r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setUndoItem(r);
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      if (workspaceId) invalidate(workspaceId, 'expenses');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'expenses', item.id, item.version);
    },
    onSuccess: (restored) => {
      setUndoItem(null);
      setMessage(`Restored “${restored.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'expenses');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const exportMut = useMutation({
    mutationFn: async () => {
      if (!workspaceId) throw new Error('No workspace selected');
      const params2: { kind?: string; category?: string; currency?: string; from?: string; to?: string } = {};
      if (kindFilter) params2.kind = kindFilter;
      if (categoryFilter) params2.category = categoryFilter;
      if (currencyFilter) params2.currency = currencyFilter;
      if (month && isValidISODate(`${month}-01`)) {
        const range = monthRange(`${month}-01`);
        params2.from = range.from;
        params2.to = range.to;
      }
      const csv = await api.exportExpensesCsv(workspaceId, params2);
      downloadText('expenses.csv', csv, 'text/csv;charset=utf-8');
      return csv;
    },
    onSuccess: () => setMessage('Expenses exported as CSV.'),
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !expensesQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Expenses"
        actions={
          <>
            <button type="button" className={btnGhost} onClick={() => exportMut.mutate()} disabled={exportMut.isPending || baseItems.length === 0}>
              {exportMut.isPending ? 'Exporting…' : 'Export CSV'}
            </button>
            <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
              {showForm ? 'Close' : 'New entry'}
            </button>
          </>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoItem(null); }}
        onUndo={undoItem ? () => restoreMut.mutate(undoItem) : undefined}
      />

      <Toolbar ariaLabel="Expense filters">
        <ToolbarField grow label="Type" htmlFor="expense-kind-filter">
          <select id="expense-kind-filter" className={inputCls} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="">All types</option>
            <option value="expense">Expenses</option>
            <option value="income">Income</option>
          </select>
        </ToolbarField>
        <ToolbarField grow label="Category" htmlFor="expense-category-filter">
          <select id="expense-category-filter" className={inputCls} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </ToolbarField>
        <ToolbarField grow label="Currency" htmlFor="expense-currency-filter">
          <select id="expense-currency-filter" className={inputCls} value={currencyFilter} onChange={(e) => setCurrencyFilter(e.target.value)}>
            <option value="">All currencies</option>
            {Array.from(new Set([defaultCurrency, ...CURRENCIES])).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </ToolbarField>
        <ToolbarField grow label="Month" htmlFor="expense-month-filter">
          <input id="expense-month-filter" type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
        </ToolbarField>
      </Toolbar>

      {summaries.length ? (
        <section aria-label="Summaries by currency" className={`${cardCls} mb-4 p-0`}>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be keyboard-focusable */}
          <div role="region" aria-label="Summaries by currency, scrollable" tabIndex={0} className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="px-3 pt-3 text-left text-[13px] font-semibold">Summaries by currency{month ? ` — ${month}` : ''}</caption>
            <thead>
              <tr className="border-b border-zinc-200 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                <th scope="col" className="px-4 py-2">Currency</th>
                <th scope="col" className="px-3 py-2 text-right">Income</th>
                <th scope="col" className="px-3 py-2 text-right">Expenses</th>
                <th scope="col" className="px-3 py-2 text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {summaries.map((s) => (
                <tr key={s.currency} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800">
                  <th scope="row" className="px-3 py-2 font-medium">{s.currency}</th>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMinor(s.incomeMinor, s.currency, locale)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMinor(s.expenseMinor, s.currency, locale)}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMinor(s.incomeMinor - s.expenseMinor, s.currency, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      ) : null}

      {showForm ? (
        <section aria-label="New expense or income" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New entry</h2>
          <ExpenseForm
            defaultDate={today}
            defaultCurrency={defaultCurrency}
            categories={categories}
            submitLabel="Save entry"
            isPending={createMut.isPending}
            onSubmit={(values, amountMinor) => createMut.mutate({ values, amountMinor })}
          />
        </section>
      ) : null}

      {expensesQuery.isLoading ? (
        <LoadingState label="Loading expenses" />
      ) : expensesQuery.isError ? (
        <ErrorState message={errorMessage(expensesQuery.error)} onRetry={() => void expensesQuery.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No entries match"
          message="Try clearing filters, or record income or an expense."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New entry
            </button>
          }
        />
      ) : (
        <ListDetail
          hasSelection={Boolean(selected)}
          onBack={() => setSelectedId(null)}
          backLabel="Back to expenses"
          heightClass="lg:h-[calc(100dvh-264px)]"
          list={
          <ul className={`${listCls} h-full divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800`} aria-label="Expenses and income">
            {filtered.map((e) => {
              const income = e.data.kind === 'income';
              const amount = e.amountMinor ?? 0;
              return (
                <li key={e.id} className={`flex min-h-11 items-center gap-2 px-3 py-2 md:min-h-9 ${selectedId === e.id ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`} aria-current={selectedId === e.id ? 'true' : undefined}>
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium text-zinc-900 dark:text-zinc-50" onClick={() => setSelectedId(e.id)}>
                    {e.title || '(untitled entry)'}
                  </button>
                  <span className="hidden shrink-0 items-center gap-2 text-xs text-zinc-500 md:flex dark:text-zinc-400">
                    <span className={badgeCls}>{income ? 'Income' : 'Expense'}</span>
                    <span className={badgeCls}>{typeof e.data.category === 'string' ? e.data.category : 'Uncategorised'}</span>
                    <span>{e.startDate ?? ''}</span>
                  </span>
                  <p className={`shrink-0 text-right text-sm font-semibold tabular-nums ${income ? 'text-emerald-700 dark:text-emerald-400' : 'text-zinc-800 dark:text-zinc-100'}`}>
                    {income ? '+' : '−'}{formatMinor(Math.abs(amount), e.currency ?? defaultCurrency, locale)}
                  </p>
                </li>
              );
            })}
          </ul>
          }
          detail={selected ? (
            <section aria-label="Expense details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled entry)'}</h2>
                <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
                  {selected.data.kind === 'income' ? 'Income' : 'Expense'} · {typeof selected.data.category === 'string' ? selected.data.category : 'Uncategorised'} ·{' '}
                  {formatMinor(selected.amountMinor ?? 0, selected.currency ?? defaultCurrency, locale)}
                </p>
              </div>
              <ExpenseForm
                key={`${selected.id}-${selected.version}`}
                initialItem={selected}
                defaultDate={today}
                defaultCurrency={defaultCurrency}
                categories={categories}
                submitLabel="Save changes"
                isPending={patchMut.isPending}
                onSubmit={(values, amountMinor) => patchMut.mutate({ values, amountMinor })}
              />
              <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
                Delete entry
              </button>
            </section>
          ) : null}
        />
      )}

      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        title="Delete this entry?"
        message={`“${selected?.title ?? ''}” will move to Trash. You can restore it from Trash.`}
        confirmLabel="Delete entry"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => selected && deleteMut.mutate(selected)}
      />
    </div>
  );
}

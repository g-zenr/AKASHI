import { useMutation } from '@tanstack/react-query';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item, ItemInput } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, inputCls, labelCls } from '../components/ui';
import { downloadText } from '../lib/csv';
import { isValidISODate, monthRange } from '../lib/dates';
import { errorMessage, todayInTz } from '../lib/format';
import { formatMinor, minorToDecimalString, parseAmountToMinor } from '../lib/money';
import { useSelectedId } from '../lib/useSelectedId';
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
            aria-describedby={`${uid}-amount-help`}
          />
          <p id={`${uid}-amount-help`} className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Stored exactly in minor units — never as a float.
          </p>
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
      setMessage(`Saved ${created.data.kind === 'income' ? 'income' : 'expense'} “${created.title}” — ${formatMinor(created.amountMinor ?? 0, created.currency ?? defaultCurrency)}.`);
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
    onSuccess: (_r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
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
    onSuccess: () => setMessage('Expenses exported as CSV. Amounts are in minor units (amount_minor) with exact decimal amounts alongside.'),
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !expensesQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Expenses"
        description="Manual income and expenses. Amounts are stored as exact integer minor units per currency — never floats."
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
      {message ? (
        <p role="status" className="mb-4 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {message}
        </p>
      ) : null}

      <div className="mb-4 grid gap-2 sm:grid-cols-4">
        <div>
          <label htmlFor="expense-kind-filter" className={labelCls}>Type</label>
          <select id="expense-kind-filter" className={inputCls} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="">All types</option>
            <option value="expense">Expenses</option>
            <option value="income">Income</option>
          </select>
        </div>
        <div>
          <label htmlFor="expense-category-filter" className={labelCls}>Category</label>
          <select id="expense-category-filter" className={inputCls} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="expense-currency-filter" className={labelCls}>Currency</label>
          <select id="expense-currency-filter" className={inputCls} value={currencyFilter} onChange={(e) => setCurrencyFilter(e.target.value)}>
            <option value="">All currencies</option>
            {Array.from(new Set([defaultCurrency, ...CURRENCIES])).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="expense-month-filter" className={labelCls}>Month</label>
          <input id="expense-month-filter" type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
      </div>

      {summaries.length ? (
        <section aria-label="Summaries by currency" className={`${cardCls} mb-5 p-0`}>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be keyboard-focusable */}
          <div role="region" aria-label="Summaries by currency, scrollable" tabIndex={0} className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="px-4 pt-3 text-left font-semibold">Summaries by currency{month ? ` — ${month}` : ''}</caption>
            <thead>
              <tr className="border-b border-zinc-200 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
                <th scope="col" className="px-4 py-2">Currency</th>
                <th scope="col" className="px-4 py-2">Income</th>
                <th scope="col" className="px-4 py-2">Expenses</th>
                <th scope="col" className="px-4 py-2">Net</th>
              </tr>
            </thead>
            <tbody>
              {summaries.map((s) => (
                <tr key={s.currency} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800">
                  <th scope="row" className="px-4 py-2 font-medium">{s.currency}</th>
                  <td className="px-4 py-2">{formatMinor(s.incomeMinor, s.currency)}</td>
                  <td className="px-4 py-2">{formatMinor(s.expenseMinor, s.currency)}</td>
                  <td className="px-4 py-2 font-medium">{formatMinor(s.incomeMinor - s.expenseMinor, s.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      ) : null}

      {showForm ? (
        <section aria-label="New expense or income" className={`${cardCls} mb-5 p-4`}>
          <h2 className="mb-3 font-semibold">New entry</h2>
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
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,440px)]">
          <ul className="space-y-2" aria-label="Expenses and income">
            {filtered.map((e) => {
              const income = e.data.kind === 'income';
              const amount = e.amountMinor ?? 0;
              return (
                <li key={e.id} className={`${cardCls} flex items-start justify-between gap-3 px-3.5 py-3 ${selectedId === e.id ? 'ring-2 ring-amber-600 dark:ring-amber-500' : ''}`}>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSelectedId(e.id)}>
                    <span className="block truncate font-medium text-zinc-900 dark:text-zinc-50">{e.title || '(untitled entry)'}</span>
                    <span className="mt-1 flex flex-wrap gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                      <span className={badgeCls}>{income ? 'Income' : 'Expense'}</span>
                      <span className={badgeCls}>{typeof e.data.category === 'string' ? e.data.category : 'Uncategorised'}</span>
                      <span>{e.startDate ?? ''}</span>
                      {e.tags.map((t) => (
                        <span key={t} className={badgeCls}>#{t}</span>
                      ))}
                    </span>
                  </button>
                  <p className={`shrink-0 text-sm font-semibold ${income ? 'text-emerald-700 dark:text-emerald-400' : 'text-zinc-800 dark:text-zinc-100'}`}>
                    {income ? '+' : '−'}{formatMinor(Math.abs(amount), e.currency ?? defaultCurrency)}
                  </p>
                </li>
              );
            })}
          </ul>

          {selected ? (
            <section aria-label="Expense details" className={`${cardCls} space-y-5 p-4`}>
              <div>
                <h2 className="font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled entry)'}</h2>
                <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
                  {selected.data.kind === 'income' ? 'Income' : 'Expense'} · {typeof selected.data.category === 'string' ? selected.data.category : 'Uncategorised'} ·{' '}
                  {formatMinor(selected.amountMinor ?? 0, selected.currency ?? defaultCurrency)} ({selected.amountMinor ?? 0} minor units)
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
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">Select an entry to edit it. Summaries above group totals per currency — currencies are never added together.</p>
          )}
        </div>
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

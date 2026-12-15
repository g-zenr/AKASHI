import { useMutation } from '@tanstack/react-query';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { ItemList, isDefaultStatus } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar, ToolbarField } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, inputCls, labelCls, sectionHeadingCls } from '../components/ui';
import { isValidISODate } from '../lib/dates';
import { errorMessage, formatDate, todayInTz } from '../lib/format';
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItemObject } from '../views/registry';

const TEMPLATES: Record<string, string> = {
  none: '',
  daily: 'What happened today?\n\nWhat am I grateful for?\n\nWhat will tomorrow bring?',
  gratitude: 'Three good things from today:\n1. \n2. \n3. ',
  weekly: 'Highlights of the week:\n\nLessons learned:\n\nNext week I will:',
};

function JournalForm({
  initialItem,
  defaultDate,
  submitLabel,
  isPending,
  onSubmit,
}: {
  initialItem?: Item | null;
  defaultDate: string;
  submitLabel: string;
  isPending?: boolean;
  onSubmit: (values: { title: string; body: string; date: string; status: string; template: string }) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const [title, setTitle] = useState(initialItem?.title ?? '');
  const [date, setDate] = useState(initialItem?.startDate ?? defaultDate);
  const [body, setBody] = useState(initialItem?.body ?? '');
  const [status, setStatus] = useState(initialItem?.status ?? 'draft');
  const [template, setTemplate] = useState(
    typeof initialItem?.data.template === 'string' ? initialItem.data.template : 'none',
  );
  const [error, setError] = useState<string | null>(null);
  const [templateUndo, setTemplateUndo] = useState<{ body: string; template: string } | null>(null);

  const applyTemplate = (next: string) => {
    const previousTemplate = template;
    setTemplate(next);
    if (next === 'none' || next === '' || !TEMPLATES[next]) {
      setTemplateUndo(null);
      return;
    }
    const insertion = TEMPLATES[next];
    setTemplateUndo({ body, template: previousTemplate });
    if (body.trim() === '') {
      setBody(insertion);
      return;
    }
    const separator = body.endsWith('\n\n') ? '' : body.endsWith('\n') ? '\n' : '\n\n';
    setBody(`${body}${separator}${insertion}`);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!isValidISODate(date)) {
      setError('Choose a valid entry date.');
      return;
    }
    setError(null);
    onSubmit({
      title: title.trim() || `Journal — ${date}`,
      body,
      date,
      status,
      template,
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-date`} className={labelCls}>Entry date</label>
          <input
            id={`${uid}-date`}
            type="date"
            required
            className={inputCls}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${uid}-status`} className={labelCls}>Status</label>
          <select id={`${uid}-status`} className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="draft">draft</option>
            <option value="published">published</option>
          </select>
        </div>
      </div>
      <div>
        <label htmlFor={`${uid}-title`} className={labelCls}>Title (optional)</label>
        <input
          id={`${uid}-title`}
          className={inputCls}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Leave blank to use the entry date"
        />
      </div>
      <div>
        <label htmlFor={`${uid}-template`} className={labelCls}>Template</label>
        <select id={`${uid}-template`} className={inputCls} value={template} onChange={(e) => applyTemplate(e.target.value)}>
          <option value="none">No template</option>
          <option value="daily">Daily review</option>
          <option value="gratitude">Gratitude</option>
          <option value="weekly">Weekly reflection</option>
        </select>
        {templateUndo ? (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300" role="status">
            <span>Template added below your text.</span>
            <button
              type="button"
              className={`${btnGhost} px-2 py-1 text-xs`}
              onClick={() => {
                setBody(templateUndo.body);
                setTemplate(templateUndo.template);
                setTemplateUndo(null);
              }}
            >
              Undo
            </button>
          </p>
        ) : null}
      </div>
      <div>
        <label htmlFor={`${uid}-body`} className={labelCls}>Entry</label>
        <textarea
          id={`${uid}-body`}
          className={inputCls}
          rows={5}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            setTemplateUndo(null);
          }}
          placeholder="How did today go?"
        />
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

export default function Journal() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const today = todayInTz(tz);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<Item | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [q, setQ] = useState('');

  const entriesQuery = useItems(workspaceId, 'journal', { limit: 100 });
  const tasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const notesQuery = useItems(workspaceId, 'notes', { limit: 100 });

  const entries = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return [...(entriesQuery.data?.items ?? [])]
      .filter((e) => !needle || `${e.title} ${e.body}`.toLowerCase().includes(needle))
      .sort((a, b) => String(b.startDate ?? b.createdAt ?? '').localeCompare(String(a.startDate ?? a.createdAt ?? '')));
  }, [entriesQuery.data, q]);
  const selected = (entriesQuery.data?.items ?? []).find((e) => e.id === selectedId) ?? null;
  const targets = useMemo(
    () => [...(tasksQuery.data?.items ?? []), ...(notesQuery.data?.items ?? []), ...(entriesQuery.data?.items ?? [])],
    [tasksQuery.data, notesQuery.data, entriesQuery.data],
  );

  const createMut = useMutation({
    mutationFn: (values: { title: string; body: string; date: string; status: string; template: string }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'journal', {
        title: values.title,
        body: values.body,
        status: values.status,
        startDate: values.date,
        data: { template: values.template },
      });
    },
    onSuccess: (created) => {
      if (workspaceId) invalidate(workspaceId, 'journal');
      setUndoItem(null);
      setShowForm(false);
      setSelectedId(created.id);
      setMessage(`Journal entry for ${created.startDate ?? ''} saved.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: (values: { title: string; body: string; date: string; status: string; template: string }) => {
      if (!workspaceId || !selected) throw new Error('No entry selected');
      return api.patchItem(workspaceId, 'journal', selected.id, {
        title: values.title,
        body: values.body,
        status: values.status,
        startDate: values.date,
        data: { ...selected.data, template: values.template },
        version: selected.version,
      });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'journal', updated);
      setMessage(`Saved entry for ${updated.startDate ?? ''}.`);
      if (workspaceId) invalidate(workspaceId, 'journal');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'journal', item.id, item.version);
    },
    onSuccess: (r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setUndoItem(r);
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      if (workspaceId) invalidate(workspaceId, 'journal');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'journal', item.id, item.version);
    },
    onSuccess: (restored) => {
      setUndoItem(null);
      setMessage(`Restored “${restored.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'journal');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !entriesQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Journal"
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New entry'}
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoItem(null); }}
        onUndo={undoItem ? () => restoreMut.mutate(undoItem) : undefined}
      />

      <Toolbar ariaLabel="Journal filters">
        <ToolbarField label="Search entries" htmlFor="journal-search">
          <input id="journal-search" className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title or text…" />
        </ToolbarField>
      </Toolbar>

      {showForm ? (
        <section aria-label="New journal entry" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New journal entry</h2>
          <JournalForm
            defaultDate={today}
            submitLabel="Save entry"
            isPending={createMut.isPending}
            onSubmit={(v) => createMut.mutate(v)}
          />
        </section>
      ) : null}

      {entriesQuery.isLoading ? (
        <LoadingState label="Loading journal" />
      ) : entriesQuery.isError ? (
        <ErrorState message={errorMessage(entriesQuery.error)} onRetry={() => void entriesQuery.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          title="No journal entries yet"
          message="Write your first entry for today. Past entries stay browsable by date."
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
          backLabel="Back to journal"
          list={
            <ItemList
              items={entries}
              timezone="UTC"
              selectedId={selectedId}
              onSelect={(i) => setSelectedId(i.id)}
              label="Journal entries"
              showBodyPreview
            />
          }
          detail={selected ? (
            <section aria-label="Journal entry details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled entry)'}</h2>
                <p className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-500">
                  <span className={badgeCls}>{selected.startDate ? formatDate(selected.startDate, 'UTC') : 'No date'}</span>
                  {!isDefaultStatus(selected) ? <span className={badgeCls}>{selected.status ?? 'draft'}</span> : null}
                  {typeof selected.data.template === 'string' && selected.data.template !== 'none' ? (
                    <span className={badgeCls}>Template: {selected.data.template}</span>
                  ) : null}
                </p>
              </div>
              <JournalForm
                key={`${selected.id}-${selected.version}`}
                initialItem={selected}
                defaultDate={today}
                submitLabel="Save changes"
                isPending={patchMut.isPending}
                onSubmit={(v) => patchMut.mutate(v)}
              />
              <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
                Delete entry
              </button>
              {workspaceId ? (
                <LinkManager
                  wsId={workspaceId}
                  itemId={selected.id}
                  targets={targets}
                  heading="Linked tasks & notes"
                  onOpenItem={(i) => navigate(routeForItemObject(i))}
                />
              ) : null}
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

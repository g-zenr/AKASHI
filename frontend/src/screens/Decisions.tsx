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
import { isValidISODate } from '../lib/dates';
import { errorMessage, formatDate, todayInTz } from '../lib/format';
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItemObject } from '../views/registry';

const STATUSES = ['proposed', 'accepted', 'rejected', 'superseded'];

interface DecisionExtras {
  alternatives: string[];
  rationale: string;
  outcome: string;
  reviewDate: string;
}

function DecisionEditor({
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
  onSubmit: (values: ItemFormValues, extras: DecisionExtras) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const alts = Array.isArray(initialItem?.data.alternatives)
    ? (initialItem.data.alternatives as unknown[]).filter((a): a is string => typeof a === 'string')
    : [];
  const [alternativesText, setAlternativesText] = useState(alts.join('\n'));
  const [rationale, setRationale] = useState(typeof initialItem?.data.rationale === 'string' ? initialItem.data.rationale : '');
  const [outcome, setOutcome] = useState(typeof initialItem?.data.outcome === 'string' ? initialItem.data.outcome : '');
  const [reviewDate, setReviewDate] = useState(typeof initialItem?.data.reviewDate === 'string' ? initialItem.data.reviewDate : '');
  const [error, setError] = useState<string | null>(null);

  const submit = (values: ItemFormValues) => {
    const alternatives = alternativesText.split('\n').map((a) => a.trim()).filter(Boolean);
    if (alternatives.length === 0) {
      setError('List at least one alternative considered.');
      return;
    }
    if (!rationale.trim()) {
      setError('Explain the rationale for this decision.');
      return;
    }
    if (reviewDate && !isValidISODate(reviewDate)) {
      setError('Choose a valid review date.');
      return;
    }
    setError(null);
    onSubmit(values, { alternatives, rationale: rationale.trim(), outcome: outcome.trim(), reviewDate });
  };

  return (
    <ItemForm
      initialItem={initialItem ?? undefined}
      defaultStatus="proposed"
      statuses={STATUSES}
      projects={projects}
      submitLabel={submitLabel}
      isPending={isPending}
      onSubmit={submit}
    >
      <div>
        <label htmlFor={`${uid}-alternatives`} className={labelCls}>Alternatives considered (one per line)</label>
        <textarea
          id={`${uid}-alternatives`}
          className={inputCls}
          rows={3}
          value={alternativesText}
          onChange={(e) => setAlternativesText(e.target.value)}
          placeholder={'Singapore\nFrankfurt'}
        />
      </div>
      <div>
        <label htmlFor={`${uid}-rationale`} className={labelCls}>Rationale</label>
        <textarea
          id={`${uid}-rationale`}
          className={inputCls}
          rows={3}
          value={rationale}
          onChange={(e) => setRationale(e.target.value)}
          placeholder="Why this choice, given the alternatives?"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${uid}-outcome`} className={labelCls}>Outcome</label>
          <input id={`${uid}-outcome`} className={inputCls} value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="What was chosen" />
        </div>
        <div>
          <label htmlFor={`${uid}-review`} className={labelCls}>Review date</label>
          <input id={`${uid}-review`} type="date" className={inputCls} value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} />
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : null}
    </ItemForm>
  );
}

function DecisionSummary({ item, tz }: { item: Item; tz: string }) {
  const alternatives = Array.isArray(item.data.alternatives)
    ? (item.data.alternatives as unknown[]).filter((a): a is string => typeof a === 'string')
    : [];
  const reviewDate = typeof item.data.reviewDate === 'string' ? item.data.reviewDate : '';
  const reviewOverdue = reviewDate !== '' && reviewDate < todayInTz(tz) && item.status !== 'superseded';
  return (
    <dl className="space-y-3 text-sm">
      <div>
        <dt className="font-medium text-zinc-700 dark:text-zinc-300">Alternatives considered</dt>
        <dd>
          {alternatives.length ? (
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-zinc-600 dark:text-zinc-300">
              {alternatives.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          ) : (
            <span className="text-zinc-500">None recorded.</span>
          )}
        </dd>
      </div>
      <div>
        <dt className="font-medium text-zinc-700 dark:text-zinc-300">Rationale</dt>
        <dd className="mt-0.5 whitespace-pre-wrap text-zinc-600 dark:text-zinc-300">
          {typeof item.data.rationale === 'string' && item.data.rationale ? item.data.rationale : 'No rationale recorded.'}
        </dd>
      </div>
      <div>
        <dt className="font-medium text-zinc-700 dark:text-zinc-300">Outcome</dt>
        <dd className="mt-0.5 text-zinc-600 dark:text-zinc-300">
          {typeof item.data.outcome === 'string' && item.data.outcome ? item.data.outcome : 'Not decided yet.'}
        </dd>
      </div>
      <div>
        <dt className="font-medium text-zinc-700 dark:text-zinc-300">Review date</dt>
        <dd className="mt-0.5 text-zinc-600 dark:text-zinc-300">
          {reviewDate ? (
            <>
              {formatDate(reviewDate, 'UTC')}
              {reviewOverdue ? ' · review overdue' : ''}
            </>
          ) : (
            'No review date set.'
          )}
        </dd>
      </div>
    </dl>
  );
}

export default function Decisions() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<Item | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showSupersede, setShowSupersede] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newOutcome, setNewOutcome] = useState('');
  const [newRationale, setNewRationale] = useState('');

  const decisionsQuery = useItems(workspaceId, 'decisions', { limit: 100 });
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const decisions = useMemo(() => decisionsQuery.data?.items ?? [], [decisionsQuery.data]);
  const selected = decisions.find((d) => d.id === selectedId) ?? null;
  const projects = (projectsQuery.data?.items ?? []).map((p) => ({ id: p.id, name: p.title || p.id }));
  const targets = useMemo(
    () => [...decisions, ...(projectsQuery.data?.items ?? [])],
    [decisions, projectsQuery.data],
  );

  const toData = (extras: DecisionExtras, base: Record<string, unknown> = {}) => ({
    ...base,
    alternatives: extras.alternatives,
    rationale: extras.rationale,
    outcome: extras.outcome,
    reviewDate: extras.reviewDate || undefined,
  });

  const createMut = useMutation({
    mutationFn: ({ values, extras }: { values: ItemFormValues; extras: DecisionExtras }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'decisions', {
        title: values.title,
        body: values.body,
        status: values.status,
        priority: values.priority || null,
        pinned: values.pinned,
        projectId: values.projectId || null,
        tags: values.tags,
        data: toData(extras),
      });
    },
    onSuccess: (created) => {
      if (workspaceId) invalidate(workspaceId, 'decisions');
      setShowForm(false);
      setSelectedId(created.id);
      setMessage(`Decision “${created.title}” recorded.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: ({ values, extras }: { values: ItemFormValues; extras: DecisionExtras }) => {
      if (!workspaceId || !selected) throw new Error('No decision selected');
      return api.patchItem(workspaceId, 'decisions', selected.id, {
        title: values.title,
        body: values.body,
        status: values.status,
        priority: values.priority || null,
        pinned: values.pinned,
        projectId: values.projectId || null,
        tags: values.tags,
        data: toData(extras, selected.data),
        version: selected.version,
      });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'decisions', updated);
      setMessage(`Saved “${updated.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'decisions');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const supersedeMut = useMutation({
    mutationFn: async () => {
      if (!workspaceId || !selected) throw new Error('No decision selected');
      const old = selected;
      const created = await api.createItem(workspaceId, 'decisions', {
        title: newTitle.trim(),
        body: old.body,
        status: 'accepted',
        projectId: old.projectId,
        tags: old.tags,
        data: {
          alternatives: Array.isArray(old.data.alternatives) ? old.data.alternatives : [],
          rationale: newRationale.trim(),
          outcome: newOutcome.trim(),
          reviewDate: typeof old.data.reviewDate === 'string' ? old.data.reviewDate : undefined,
        },
      });
      await api.createLink(workspaceId, { sourceId: created.id, targetId: old.id, relation: 'supersedes' });
      await api.patchItem(workspaceId, 'decisions', old.id, { status: 'superseded', version: old.version });
      return created;
    },
    onSuccess: (created) => {
      setShowSupersede(false);
      setNewTitle('');
      setNewOutcome('');
      setNewRationale('');
      setSelectedId(created.id);
      setMessage(`“${selected?.title ?? 'Decision'}” superseded by “${created.title}”. The original wording is unchanged.`);
      if (workspaceId) invalidate(workspaceId, 'decisions');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'decisions', item.id, item.version);
    },
    onSuccess: (r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setUndoItem(r);
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      if (workspaceId) invalidate(workspaceId, 'decisions');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'decisions', item.id, item.version);
    },
    onSuccess: (restored) => {
      setUndoItem(null);
      setMessage(`Restored “${restored.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'decisions');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const submitSupersede = (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newOutcome.trim() || !newRationale.trim()) {
      setMessage('Give the replacement decision a title, outcome, and rationale.');
      return;
    }
    supersedeMut.mutate();
  };

  if (!workspaceId && !decisionsQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Decisions"
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New decision'}
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoItem(null); }}
        onUndo={undoItem ? () => restoreMut.mutate(undoItem) : undefined}
      />

      {showForm ? (
        <section aria-label="New decision" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New decision</h2>
          <DecisionEditor
            projects={projects}
            submitLabel="Record decision"
            isPending={createMut.isPending}
            onSubmit={(values, extras) => createMut.mutate({ values, extras })}
          />
        </section>
      ) : null}

      {decisionsQuery.isLoading ? (
        <LoadingState label="Loading decisions" />
      ) : decisionsQuery.isError ? (
        <ErrorState message={errorMessage(decisionsQuery.error)} onRetry={() => void decisionsQuery.refetch()} />
      ) : decisions.length === 0 ? (
        <EmptyState
          title="No decisions recorded"
          message="Capture an important choice with its alternatives and rationale so future you can see why."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New decision
            </button>
          }
        />
      ) : (
        <ListDetail
          hasSelection={Boolean(selected)}
          onBack={() => setSelectedId(null)}
          backLabel="Back to decisions"
          list={<ItemList items={decisions} timezone={tz} selectedId={selectedId} onSelect={(i) => setSelectedId(i.id)} label="Decisions" />}
          detail={selected ? (
            <section aria-label="Decision details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled decision)'}</h2>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-500">
                  {!isDefaultStatus(selected) ? <span className={badgeCls}>{selected.status ?? 'proposed'}</span> : null}
                  {typeof selected.data.reviewDate === 'string' && selected.data.reviewDate ? (
                    <span className={badgeCls}>Review {selected.data.reviewDate}</span>
                  ) : null}
                  {selected.tags.map((t) => (
                    <span key={t} className={badgeCls}>#{t}</span>
                  ))}
                </div>
              </div>
              <DecisionSummary item={selected} tz={tz} />

              {selected.status !== 'superseded' ? (
                <div className="space-y-3 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
                  <h3 className={sectionHeadingCls}>Supersede this decision</h3>
                  {showSupersede ? (
                    <form onSubmit={submitSupersede} className="space-y-3">
                      <div>
                        <label htmlFor="supersede-title" className={labelCls}>New decision title</label>
                        <input id="supersede-title" className={inputCls} required value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
                      </div>
                      <div>
                        <label htmlFor="supersede-outcome" className={labelCls}>New outcome</label>
                        <input id="supersede-outcome" className={inputCls} required value={newOutcome} onChange={(e) => setNewOutcome(e.target.value)} />
                      </div>
                      <div>
                        <label htmlFor="supersede-rationale" className={labelCls}>New rationale</label>
                        <textarea id="supersede-rationale" className={inputCls} rows={3} required value={newRationale} onChange={(e) => setNewRationale(e.target.value)} />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="submit" className={btnPrimary} disabled={supersedeMut.isPending}>
                          {supersedeMut.isPending ? 'Creating…' : 'Create replacement decision'}
                        </button>
                        <button type="button" className={btnGhost} onClick={() => setShowSupersede(false)}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button type="button" className={btnGhost} onClick={() => { setShowSupersede(true); setNewTitle(`${selected.title} (revised)`); }}>
                      Supersede…
                    </button>
                  )}
                </div>
              ) : (
                <p className="rounded-md border border-zinc-200 px-3 py-2 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">
                  This decision has been superseded. Its original wording is preserved above.
                </p>
              )}

              <DecisionEditor
                key={`${selected.id}-${selected.version}`}
                initialItem={selected}
                projects={projects}
                submitLabel="Save changes"
                isPending={patchMut.isPending}
                onSubmit={(values, extras) => patchMut.mutate({ values, extras })}
              />
              <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
                Delete decision
              </button>
              {workspaceId ? (
                <LinkManager
                  wsId={workspaceId}
                  itemId={selected.id}
                  targets={targets}
                  heading="Links"
                  onOpenItem={(i) => navigate(routeForItemObject(i))}
                />
              ) : null}
            </section>
          ) : null}
        />
      )}

      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        title="Delete this decision?"
        message={`“${selected?.title ?? ''}” will move to Trash. You can restore it from Trash.`}
        confirmLabel="Delete decision"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => selected && deleteMut.mutate(selected)}
      />
    </div>
  );
}

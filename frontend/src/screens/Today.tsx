import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDashboard, useInvalidateItems, useUpdateCachedItem } from '../api/hooks';
import type { Item } from '../api/types';
import { ItemList } from '../components/ItemList';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader, Toast } from '../components/States';
import { listCls, sectionHeadingCls } from '../components/ui';
import { isDone, todayInTz } from '../lib/format';
import { submitItemMutation } from '../offline/client';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItem, routeForItemObject } from '../views/registry';
import { errorMessage } from '../lib/format';

export default function Today() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const qc = useQueryClient();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [message, setMessage] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<Item | null>(null);
  const dash = useDashboard(workspaceId);
  const navigate = useNavigate();
  const openItem = (i: Item) => navigate(routeForItemObject(i));

  const toggleMut = useMutation({
    mutationFn: async (item: Item) => {
      if (!workspaceId) throw new Error('No workspace');
      const done = Boolean(item.status && ['done', 'completed', 'complete', 'closed'].includes(item.status.toLowerCase())) || Boolean(item.completedAt);
      return submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: done ? 'reopen' : 'complete',
        id: item.id, baseVersion: item.version, baseItem: item, patch: {},
      });
    },
    onSuccess: (result) => {
      if (workspaceId) {
        updateCached(workspaceId, 'tasks', result.item);
        invalidate(workspaceId);
      }
      void qc.invalidateQueries({ queryKey: ['dashboard', workspaceId] });
      const done = isDone(result.item.status);
      setUndoItem(done ? result.item : null);
      setMessage(result.queued
        ? `“${result.item.title}” ${done ? 'completed' : 'reopened'} on this device — pending sync.`
        : `“${result.item.title}” ${done ? 'completed' : 'reopened'}.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !dash.isLoading) return <NoWorkspaceState />;
  if (dash.isLoading) return <LoadingState label="Loading today" />;
  if (dash.isError) return <ErrorState message={errorMessage(dash.error)} onRetry={() => void dash.refetch()} />;

  const d = dash.data;
  if (!d) return <EmptyState title="Nothing here yet" message="Your dashboard is empty." />;

  const hasAny = d.today.length + d.overdue.length + d.upcoming.length + d.activeProjects.length + d.pinnedNotes.length > 0;
  const PREVIEW = 10;
  const moreLink = (label: string, to: string, total: number) =>
    total > PREVIEW ? (
      <p className="pt-1 text-sm">
        <Link to={to} className="font-medium text-amber-700 hover:underline dark:text-amber-400">
          View all {label} ({total})
        </Link>
      </p>
    ) : null;

  const taskSection = (label: string, heading: string, items: Item[], emptyText: string) => (
    <section aria-label={label} className="space-y-2">
      {items.length ? (
        <>
          <h2 className={sectionHeadingCls}>{heading} ({items.length})</h2>
          <ItemList items={items.slice(0, PREVIEW)} timezone={tz} onToggleComplete={(i) => toggleMut.mutate(i)} onSelect={openItem} label={label} />
          {moreLink('tasks', '/tasks', items.length)}
        </>
      ) : (
        <p className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
          <span className={sectionHeadingCls}>{heading}</span><span>{emptyText}</span>
        </p>
      )}
    </section>
  );

  const linkList = (label: string, heading: string, items: Item[], emptyText: string, fallback: string, to: string) => (
    <section aria-label={label} className="space-y-2">
      {items.length ? (
        <>
          <h2 className={sectionHeadingCls}>{heading} ({items.length})</h2>
          <ul className={`${listCls} divide-y divide-zinc-200 dark:divide-zinc-800`}>
            {items.slice(0, PREVIEW).map((p) => (
              <li key={p.id} className="flex min-h-11 items-center gap-2 px-3 py-2 md:min-h-9">
                <Link to={routeForItem(p.type || 'project', p.id)} className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50">
                  {p.title || fallback}
                </Link>
                {p.body ? <span className="hidden max-w-[45%] truncate text-sm text-zinc-500 md:block dark:text-zinc-400">{p.body}</span> : null}
              </li>
            ))}
          </ul>
          {moreLink(label === 'Active projects' ? 'projects' : 'notes', to, items.length)}
        </>
      ) : (
        <p className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
          <span>{heading}</span><span>{emptyText}</span>
        </p>
      )}
    </section>
  );

  return (
    <div>
      <PageHeader title="Today" description={todayInTz(tz)} />
      {toggleMut.isError ? (
        <p role="alert" className="mb-4 text-sm text-red-600 dark:text-red-400">{errorMessage(toggleMut.error)}</p>
      ) : null}
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoItem(null); }}
        onUndo={undoItem ? () => toggleMut.mutate(undoItem) : undefined}
      />
      {!hasAny && d.inboxCount === 0 ? (
        <EmptyState title="A clear day" message="Nothing due today. Capture something new." />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
          <div className="min-w-0 space-y-4">
            {taskSection('Overdue tasks', 'Overdue', d.overdue, 'Nothing overdue')}
            {taskSection('Today tasks', 'Today', d.today, 'Nothing scheduled')}
            {taskSection('Upcoming tasks', 'Upcoming', d.upcoming, 'Nothing upcoming')}
          </div>
          <div className="min-w-0 space-y-4">
            {linkList('Active projects', 'Active projects', d.activeProjects, 'None', '(untitled project)', '/projects')}
            {linkList('Pinned notes', 'Pinned notes', d.pinnedNotes, 'None pinned', '(untitled note)', '/notes')}
            <section aria-label="Inbox">
              <p className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-700 dark:border-zinc-800 dark:text-zinc-200">
                <span className="min-w-0 truncate">Inbox: {d.inboxCount} waiting</span>
                <Link to="/inbox" className="shrink-0 font-medium text-amber-700 hover:underline dark:text-amber-400">Open inbox</Link>
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

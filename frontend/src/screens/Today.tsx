import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDashboard, useInvalidateItems, useUpdateCachedItem } from '../api/hooks';
import type { Item } from '../api/types';
import { ItemList } from '../components/ItemList';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { badgeCls, cardCls } from '../components/ui';
import { isDone, todayInTz } from '../lib/format';
import { submitItemMutation } from '../offline/client';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItem } from '../views/registry';
import { errorMessage } from '../lib/format';

export default function Today() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const qc = useQueryClient();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [message, setMessage] = useState<string | null>(null);
  const dash = useDashboard(workspaceId);
  const navigate = useNavigate();
  const openItem = (i: Item) => navigate(routeForItem(i.type || 'task', i.id));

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
      setMessage(result.queued
        ? `“${result.item.title}” ${isDone(result.item.status) ? 'completed' : 'reopened'} on this device — pending sync.`
        : null);
    },
  });

  if (!workspaceId && !dash.isLoading) return <NoWorkspaceState />;
  if (dash.isLoading) return <LoadingState label="Loading today" />;
  if (dash.isError) return <ErrorState message={errorMessage(dash.error)} onRetry={() => void dash.refetch()} />;

  const d = dash.data;
  if (!d) return <EmptyState title="Nothing here yet" message="Your dashboard is empty." />;

  const hasAny = d.today.length + d.overdue.length + d.upcoming.length + d.activeProjects.length + d.pinnedNotes.length > 0;
  // WP12 PERF-07: render bounded previews (10/section) instead of up to
  // 250 items; full paginated lists live on the collection screens.
  const PREVIEW = 10;
  const moreLink = (label: string, to: string, total: number) =>
    total > PREVIEW ? (
      <p className="pt-1 text-sm">
        <Link to={to} className="font-medium text-amber-700 hover:underline dark:text-amber-400">
          View all {label} ({total})
        </Link>
      </p>
    ) : null;

  return (
    <div>
      <PageHeader
        title="Today"
        description={`${todayInTz(tz)} · ${workspace?.name ?? ''}`}
        actions={
          <Link to="/inbox" className={badgeCls}>
            Inbox: {d.inboxCount} waiting
          </Link>
        }
      />
      {toggleMut.isError ? (
        <p role="alert" className="mb-4 text-sm text-red-600 dark:text-red-400">{errorMessage(toggleMut.error)}</p>
      ) : null}
      {message ? (
        <p role="status" className="mb-4 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">{message}</p>
      ) : null}
      {!hasAny && d.inboxCount === 0 ? (
        <EmptyState title="A clear day" message="Nothing due today. Capture something with the + button or press C." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <section aria-label="Overdue tasks" className="space-y-2">
            <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Overdue ({d.overdue.length})</h2>
            {d.overdue.length ? (
              <>
                <ItemList items={d.overdue.slice(0, PREVIEW)} timezone={tz} onToggleComplete={(i) => toggleMut.mutate(i)} onSelect={openItem} label="Overdue tasks" />
                {moreLink('tasks', '/tasks', d.overdue.length)}
              </>
            ) : (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">Nothing overdue.</p>
            )}
          </section>
          <section aria-label="Today tasks" className="space-y-2">
            <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Today ({d.today.length})</h2>
            {d.today.length ? (
              <>
                <ItemList items={d.today.slice(0, PREVIEW)} timezone={tz} onToggleComplete={(i) => toggleMut.mutate(i)} onSelect={openItem} label="Today tasks" />
                {moreLink('tasks', '/tasks', d.today.length)}
              </>
            ) : (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">Nothing scheduled for today.</p>
            )}
          </section>
          <section aria-label="Upcoming tasks" className="space-y-2">
            <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Upcoming ({d.upcoming.length})</h2>
            {d.upcoming.length ? (
              <>
                <ItemList items={d.upcoming.slice(0, PREVIEW)} timezone={tz} onToggleComplete={(i) => toggleMut.mutate(i)} onSelect={openItem} label="Upcoming tasks" />
                {moreLink('tasks', '/tasks', d.upcoming.length)}
              </>
            ) : (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">Nothing upcoming.</p>
            )}
          </section>
          <section aria-label="Active projects" className="space-y-2">
            <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Active projects ({d.activeProjects.length})</h2>
            {d.activeProjects.length ? (
              <ul className="space-y-2">
                {d.activeProjects.slice(0, PREVIEW).map((p) => (
                  <li key={p.id} className={`${cardCls} px-3.5 py-3`}>
                    <Link to={routeForItem(p.type || 'project', p.id)} className="font-medium text-zinc-900 hover:underline dark:text-zinc-50">
                      {p.title || '(untitled project)'}
                    </Link>
                    {p.body ? <p className="mt-1 line-clamp-2 text-sm text-zinc-500 dark:text-zinc-400">{p.body}</p> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">No active projects.</p>
            )}
            {d.activeProjects.length ? moreLink('projects', '/projects', d.activeProjects.length) : null}
          </section>
          <section aria-label="Pinned notes" className="space-y-2 lg:col-span-2">
            <h2 className="font-semibold text-zinc-900 dark:text-zinc-50">Pinned notes ({d.pinnedNotes.length})</h2>
            {d.pinnedNotes.length ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {d.pinnedNotes.slice(0, PREVIEW).map((n) => (
                  <li key={n.id} className={`${cardCls} px-3.5 py-3`}>
                    <Link to={routeForItem(n.type || 'note', n.id)} className="font-medium text-zinc-900 hover:underline dark:text-zinc-50">
                      {n.title || '(untitled note)'}
                    </Link>
                    {n.body ? <p className="mt-1 line-clamp-3 text-sm text-zinc-500 dark:text-zinc-400">{n.body}</p> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">No pinned notes. Pin a note to keep it here.</p>
            )}
            {d.pinnedNotes.length ? moreLink('notes', '/notes', d.pinnedNotes.length) : null}
          </section>
          <section aria-label="Inbox" className="lg:col-span-2">
            <div className={`${cardCls} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
              <p className="text-sm text-zinc-700 dark:text-zinc-200">
                <span className="font-semibold">{d.inboxCount}</span> item{d.inboxCount === 1 ? '' : 's'} waiting in your inbox to be classified.
              </p>
              <Link to="/inbox" className="text-sm font-medium text-amber-700 hover:underline dark:text-amber-400">Open inbox</Link>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

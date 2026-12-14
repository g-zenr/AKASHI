import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useActivity } from '../api/hooks';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toolbar, ToolbarField } from '../components/States';
import { badgeCls, btnGhost, inputCls, listCls } from '../components/ui';
import { errorMessage, formatDateTime } from '../lib/format';
import { routeForItem, typeRegistry } from '../views/registry';
import { useWorkspace } from '../workspace/WorkspaceContext';

const TYPE_OPTIONS = ['task', 'note', 'project', 'event', 'journal', 'bookmark', 'document', 'decision', 'habit', 'goal', 'expense', 'learning'];

export default function ActivityScreen() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const [typeFilter, setTypeFilter] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [cursor, setCursor] = useState('');

  const query = useActivity(workspaceId, {
    type: typeFilter || undefined,
    from: from || undefined,
    to: to || undefined,
    cursor: cursor || undefined,
  });

  const resetAnd = (fn: () => void) => {
    setCursor('');
    fn();
  };

  const items = query.data?.items ?? [];
  const nextCursor = query.data?.nextCursor ?? null;

  if (!workspaceId && !query.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader title="Activity" />

      <Toolbar ariaLabel="Activity filters">
        <ToolbarField grow label="Module" htmlFor="activity-type">
          <select
            id="activity-type"
            className={inputCls}
            value={typeFilter}
            onChange={(e) => resetAnd(() => setTypeFilter(e.target.value))}
          >
            <option value="">All modules</option>
            {TYPE_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {typeRegistry[t]?.label ?? t}
              </option>
            ))}
          </select>
        </ToolbarField>
        <ToolbarField grow label="From" htmlFor="activity-from">
          <input id="activity-from" type="date" className={inputCls} value={from} onChange={(e) => resetAnd(() => setFrom(e.target.value))} />
        </ToolbarField>
        <ToolbarField grow label="To" htmlFor="activity-to">
          <input id="activity-to" type="date" className={inputCls} value={to} onChange={(e) => resetAnd(() => setTo(e.target.value))} />
        </ToolbarField>
      </Toolbar>

      {query.isLoading && items.length === 0 ? (
        <LoadingState label="Loading activity" />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No activity in this range"
          message="Changes you make will appear here. Try widening the dates or choosing another module."
        />
      ) : (
        <>
        <ListDetail
          hasSelection={false}
          onBack={() => undefined}
          list={
          <ul className={`${listCls} h-full divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800`} aria-label="Activity">
            {items.map((a) => (
              <li key={a.id} className="flex min-h-11 items-center gap-2 px-3 py-2 md:min-h-9">
                <p className="min-w-0 flex-1 truncate text-sm text-zinc-800 dark:text-zinc-100">
                  <span className="font-medium capitalize">{a.action}</span>{' '}
                  {a.title ? (
                    <span className="font-medium">{a.title}</span>
                  ) : (
                    <span className="text-zinc-500">(deleted item)</span>
                  )}
                  <span className="hidden text-xs font-normal text-zinc-500 sm:inline dark:text-zinc-400">
                    {' '}· {typeRegistry[a.itemType]?.singular ?? a.itemType} · {formatDateTime(a.at, tz)}
                  </span>
                </p>
                <span className="flex shrink-0 items-center gap-2">
                  {a.deleted ? <span className={badgeCls}>Deleted target</span> : null}
                  {!a.deleted && a.itemId ? (
                    <Link to={routeForItem(a.itemType, a.itemId, a.parentId)} className={`${btnGhost} px-2 py-1 text-xs`}>
                      Open
                    </Link>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          }
          detail={null}
        />
          <div className="mt-4 flex flex-wrap gap-2">
            {nextCursor ? (
              <button type="button" className={btnGhost} disabled={query.isFetching} onClick={() => setCursor(nextCursor)}>
                {query.isFetching ? 'Loading…' : 'Load older activity'}
              </button>
            ) : null}
            {cursor ? (
              <button type="button" className={btnGhost} disabled={query.isFetching} onClick={() => setCursor('')}>
                Back to newest
              </button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

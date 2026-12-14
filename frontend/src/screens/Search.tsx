import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { qk } from '../api/hooks';
import { EmptyState, ErrorState, ListDetail, NoWorkspaceState, PageHeader, Toolbar, ToolbarField } from '../components/States';
import { badgeCls, inputCls, listCls } from '../components/ui';
import { errorMessage } from '../lib/format';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItem } from '../views/registry';

/** The server wraps matched terms in <b>…</b>; show the text without raw HTML. */
export function plainExcerpt(excerpt: string): string {
  return excerpt
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

export default function Search() {
  const { workspaceId } = useWorkspace();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => setQ(input.trim()), 300);
    return () => window.clearTimeout(t);
  }, [input]);

  const searchQuery = useQuery({
    queryKey: qk.search(workspaceId ?? '', q, type, tag),
    queryFn: () => api.search(workspaceId as string, { q, ...(type ? { type } : {}), ...(tag.trim() ? { tag: tag.trim() } : {}) }),
    enabled: Boolean(workspaceId && q.length >= 2),
  });

  if (!workspaceId) return <NoWorkspaceState />;

  const results = searchQuery.data?.results ?? [];

  return (
    <div>
      <PageHeader title="Search" />
      <Toolbar ariaLabel="Search filters">
        <ToolbarField grow label="Query" htmlFor="global-search">
          <input
            id="global-search"
            data-autofocus
            className={inputCls}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type at least 2 characters…"
            type="search"
          />
        </ToolbarField>
        <ToolbarField grow label="Type" htmlFor="search-type">
          <select id="search-type" className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            <option value="task">Tasks</option>
            <option value="note">Notes</option>
            <option value="project">Projects</option>
            <option value="inbox">Inbox</option>
          </select>
        </ToolbarField>
        <ToolbarField grow label="Tag" htmlFor="search-tag">
          <input id="search-tag" className={inputCls} value={tag} onChange={(e) => setTag(e.target.value)} placeholder="tag" />
        </ToolbarField>
      </Toolbar>

      {q.length < 2 ? (
        <EmptyState title="Start typing to search" message="Results show excerpts from matching items." />
      ) : searchQuery.isLoading || searchQuery.isFetching ? (
        <p role="status" className="text-sm text-zinc-500">Searching…</p>
      ) : searchQuery.isError ? (
        <ErrorState message={errorMessage(searchQuery.error)} onRetry={() => void searchQuery.refetch()} />
      ) : results.length === 0 ? (
        <EmptyState title={`No results for “${q}”`} message="Try a different word, or clear the tag and type filters." />
      ) : (
        <ListDetail
          hasSelection={false}
          onBack={() => undefined}
          list={
        <ul className={`${listCls} h-full divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800`} aria-label="Search results">
          {results.map((r) => (
            <li key={r.item.id} className="px-3 py-2">
              <button type="button" className="block w-full text-left" onClick={() => navigate(routeForItem(r.item.type, r.item.id))}>
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">{r.item.title || '(untitled)'}</span>
                  <span className={`${badgeCls} shrink-0`}>{r.item.type || 'item'}</span>
                  {r.item.tags.slice(0, 2).map((t) => (
                    <span key={t} className={`${badgeCls} hidden shrink-0 sm:inline-flex`}>#{t}</span>
                  ))}
                </span>
                {r.excerpt ? <span className="mt-1 block truncate text-sm text-zinc-600 dark:text-zinc-300">{plainExcerpt(r.excerpt)}</span> : r.item.body ? (
                  <span className="mt-1 block truncate text-sm text-zinc-600 dark:text-zinc-300">{r.item.body}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
          }
          detail={null}
        />
      )}
    </div>
  );
}

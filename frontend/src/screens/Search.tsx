import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { qk } from '../api/hooks';
import { EmptyState, ErrorState, NoWorkspaceState, PageHeader } from '../components/States';
import { badgeCls, cardCls, inputCls, labelCls } from '../components/ui';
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
      <PageHeader title="Search" description="Search tasks, notes, projects, and inbox items in this workspace." />
      <div className="mb-5 grid gap-2 sm:grid-cols-[1fr_180px_180px]">
        <div>
          <label htmlFor="global-search" className={labelCls}>Query</label>
          <input
            id="global-search"
            data-autofocus
            className={inputCls}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type at least 2 characters…"
            type="search"
          />
        </div>
        <div>
          <label htmlFor="search-type" className={labelCls}>Type</label>
          <select id="search-type" className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            <option value="task">Tasks</option>
            <option value="note">Notes</option>
            <option value="project">Projects</option>
            <option value="inbox">Inbox</option>
          </select>
        </div>
        <div>
          <label htmlFor="search-tag" className={labelCls}>Tag</label>
          <input id="search-tag" className={inputCls} value={tag} onChange={(e) => setTag(e.target.value)} placeholder="tag" />
        </div>
      </div>

      {q.length < 2 ? (
        <EmptyState title="Start typing to search" message="Results show excerpts from matching items, newest ranking first as returned by the server." />
      ) : searchQuery.isLoading || searchQuery.isFetching ? (
        <p role="status" className="text-sm text-zinc-500">Searching…</p>
      ) : searchQuery.isError ? (
        <ErrorState message={errorMessage(searchQuery.error)} onRetry={() => void searchQuery.refetch()} />
      ) : results.length === 0 ? (
        <EmptyState title={`No results for “${q}”`} message="Try a different word, or clear the tag and type filters." />
      ) : (
        <ul className="space-y-2" aria-label="Search results">
          {results.map((r) => (
            <li key={r.item.id} className={`${cardCls} px-4 py-3`}>
              <button type="button" className="block w-full text-left" onClick={() => navigate(routeForItem(r.item.type, r.item.id))}>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-zinc-900 dark:text-zinc-50">{r.item.title || '(untitled)'}</span>
                  <span className={badgeCls}>{r.item.type || 'item'}</span>
                  {r.item.tags.map((t) => (
                    <span key={t} className={badgeCls}>#{t}</span>
                  ))}
                </span>
                {r.excerpt ? <span className="mt-1 block text-sm text-zinc-600 dark:text-zinc-300">{plainExcerpt(r.excerpt)}</span> : r.item.body ? (
                  <span className="mt-1 line-clamp-2 block text-sm text-zinc-600 dark:text-zinc-300">{r.item.body}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

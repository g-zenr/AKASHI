import { Suspense, lazy, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useGraph, useItems } from '../api/hooks';
import { RELATIONS } from '../components/LinkManager';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { badgeCls, btnGhost, btnPrimary, cardCls, inputCls, labelCls } from '../components/ui';
import { errorMessage } from '../lib/format';
import { routeForItem, typeRegistry } from '../views/registry';
import { useWorkspace } from '../workspace/WorkspaceContext';

const GraphCanvas = lazy(() => import('./GraphCanvas'));

function isSmallScreen(): boolean {
  try {
    return window.matchMedia('(max-width: 767px)').matches;
  } catch {
    return false;
  }
}

export default function Graph() {
  const { workspaceId } = useWorkspace();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [root, setRoot] = useState('');
  const [depth, setDepth] = useState(1);
  const [typeFilter, setTypeFilter] = useState('');
  const [relationFilter, setRelationFilter] = useState('');
  const [view, setView] = useState<'graph' | 'list'>(() => (isSmallScreen() ? 'list' : 'graph'));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [relation, setRelation] = useState('related');

  const graphQuery = useGraph(workspaceId, {
    root: root || undefined,
    depth,
    type: typeFilter || undefined,
    relation: relationFilter || undefined,
  });
  // Options for the root/link forms come from every visible item type.
  const tasksQ = useItems(workspaceId, 'tasks', { limit: 100 });
  const notesQ = useItems(workspaceId, 'notes', { limit: 100 });
  const projectsQ = useItems(workspaceId, 'projects', { limit: 100 });
  const nodes = useMemo(() => graphQuery.data?.nodes ?? [], [graphQuery.data]);
  const edges = useMemo(() => graphQuery.data?.edges ?? [], [graphQuery.data]);
  const selectedNode = nodes.find((n) => n.id === selectedId) ?? null;
  const titleOf = (id: string) => nodes.find((n) => n.id === id)?.title ?? id;
  const typeLabel = (t: string) => typeRegistry[t]?.singular ?? t;

  const options = useMemo(() => {
    const seen = new Map<string, { id: string; title: string; type: string }>();
    for (const n of nodes) seen.set(n.id, n);
    for (const item of [...(tasksQ.data?.items ?? []), ...(notesQ.data?.items ?? []), ...(projectsQ.data?.items ?? [])]) {
      if (!seen.has(item.id)) seen.set(item.id, { id: item.id, title: item.title || '(untitled)', type: item.type });
    }
    return Array.from(seen.values()).sort((a, b) => a.title.localeCompare(b.title));
  }, [nodes, tasksQ.data, notesQ.data, projectsQ.data]);

  const linkMut = useMutation({
    mutationFn: () => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createLink(workspaceId, { sourceId, targetId, relation });
    },
    onSuccess: () => {
      setMessage(`Linked “${titleOf(sourceId)}” → “${titleOf(targetId)}” (${relation.replace(/_/g, ' ')}).`);
      void qc.invalidateQueries({ queryKey: ['graph', workspaceId ?? ''] });
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const submitLink = (e: FormEvent) => {
    e.preventDefault();
    if (!sourceId || !targetId) {
      setMessage('Choose both items to link.');
      return;
    }
    if (sourceId === targetId) {
      setMessage('An item cannot link to itself.');
      return;
    }
    linkMut.mutate();
  };

  const expand = (id: string) => {
    setRoot(id);
    setSelectedId(id);
  };

  if (!workspaceId && !graphQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Graph"
        description="Typed links between your items. On small screens the accessible list is shown by default; the visual graph is one tap away on larger screens."
        actions={
          <div className="flex rounded-md border border-zinc-300 dark:border-zinc-700" role="group" aria-label="Graph view">
            <button
              type="button"
              aria-pressed={view === 'graph'}
              className={`px-3 py-2 text-sm ${view === 'graph' ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : ''}`}
              onClick={() => setView('graph')}
            >
              Graph
            </button>
            <button
              type="button"
              aria-pressed={view === 'list'}
              className={`px-3 py-2 text-sm ${view === 'list' ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : ''}`}
              onClick={() => setView('list')}
            >
              List
            </button>
          </div>
        }
      />
      {message ? (
        <p role="status" className="mb-4 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {message}
        </p>
      ) : null}

      <div className="mb-4 grid gap-2 sm:grid-cols-4">
        <div>
          <label htmlFor="graph-root" className={labelCls}>Root item</label>
          <select id="graph-root" className={inputCls} value={root} onChange={(e) => { setRoot(e.target.value); setSelectedId(e.target.value || null); }}>
            <option value="">Whole workspace (bounded)</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.title} ({typeLabel(o.type)})</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="graph-depth" className={labelCls}>Depth</label>
          <select id="graph-depth" className={inputCls} value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
            <option value={1}>1 step</option>
            <option value={2}>2 steps</option>
            <option value={3}>3 steps (max)</option>
          </select>
        </div>
        <div>
          <label htmlFor="graph-type" className={labelCls}>Item type</label>
          <select id="graph-type" className={inputCls} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All types</option>
            {Object.values(typeRegistry).map((t) => (
              <option key={t.type} value={t.type}>{t.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="graph-relation" className={labelCls}>Relation</label>
          <select id="graph-relation" className={inputCls} value={relationFilter} onChange={(e) => setRelationFilter(e.target.value)}>
            <option value="">All relations</option>
            {RELATIONS.map((r) => (
              <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
            ))}
            <option value="attachment">attachment</option>
          </select>
        </div>
      </div>

      {graphQuery.isLoading ? (
        <LoadingState label="Loading graph" />
      ) : graphQuery.isError ? (
        <ErrorState message={errorMessage(graphQuery.error)} onRetry={() => void graphQuery.refetch()} />
      ) : nodes.length === 0 ? (
        <EmptyState
          title="No items match these filters"
          message="Try widening the type or relation filter, or create links below once items exist."
        />
      ) : (
        <div className="space-y-5">
          {graphQuery.data?.truncated ? (
            <p role="status" className="rounded-md border border-amber-500/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              Graph truncated at the workspace bound (200 items / 500 links). Pick a root item or filter by type to see a smaller neighborhood.
            </p>
          ) : null}

          {view === 'graph' ? (
            <Suspense fallback={<LoadingState label="Loading graph visualization" />}>
              <GraphCanvas data={graphQuery.data ?? { nodes: [], edges: [], truncated: false }} selectedId={selectedId} onSelect={(id) => setSelectedId(id)} />
            </Suspense>
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              List view — the same items and typed links as the graph, in reading order. This is the default on small screens.
            </p>
          )}

          <div className="grid items-start gap-5 lg:grid-cols-2">
            <section aria-label="Graph items" className={`${cardCls} p-4`}>
              <h2 className="mb-2 font-semibold">Items ({nodes.length})</h2>
              <ul className="space-y-1.5">
                {nodes.map((n) => (
                  <li key={n.id} className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm dark:border-zinc-800 ${selectedId === n.id ? 'border-amber-600 dark:border-amber-500' : 'border-zinc-200'}`}>
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSelectedId(n.id)} aria-pressed={selectedId === n.id}>
                      <span className="block truncate font-medium">{n.title || '(untitled)'}</span>
                      <span className="text-xs text-zinc-500">{typeLabel(n.type)}</span>
                    </button>
                    <span className="flex shrink-0 gap-1.5">
                      <button type="button" className={`${btnGhost} px-2 py-1 text-xs`} onClick={() => expand(n.id)} aria-label={`Expand neighborhood around ${n.title}`}>
                        Expand
                      </button>
                      <button type="button" className={`${btnGhost} px-2 py-1 text-xs`} onClick={() => navigate(routeForItem(n.type, n.id))} aria-label={`Open ${n.title}`}>
                        Open
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
              {selectedNode ? (
                <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-300" role="status">
                  Selected: <span className="font-medium">{selectedNode.title}</span> ({typeLabel(selectedNode.type)}). Use Expand to center the graph on it, or Open to view it.
                </p>
              ) : null}
            </section>

            <section aria-label="Typed links" className={`${cardCls} p-4`}>
              <h2 className="mb-2 font-semibold">Typed links ({edges.length})</h2>
              {edges.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">No links match. Create one below.</p>
              ) : (
                <ul className="space-y-1.5">
                  {edges.map((e) => (
                    <li key={e.id} className="rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                      <span className="font-medium">{titleOf(e.source)}</span>{' '}
                      <span className={badgeCls}>{e.relation.replace(/_/g, ' ')}</span>{' '}
                      <span className="font-medium">{titleOf(e.target)}</span>
                    </li>
                  ))}
                </ul>
              )}

              <form onSubmit={submitLink} className="mt-4 space-y-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                <h3 className="font-semibold">Create a typed link</h3>
                <div>
                  <label htmlFor="link-source" className={labelCls}>From</label>
                  <select id="link-source" className={inputCls} value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                    <option value="">Choose an item…</option>
                    {options.map((o) => (
                      <option key={o.id} value={o.id}>{o.title} ({typeLabel(o.type)})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="link-relation" className={labelCls}>Link relation</label>
                  <select id="link-relation" className={inputCls} value={relation} onChange={(e) => setRelation(e.target.value)}>
                    {RELATIONS.map((r) => (
                      <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="link-target" className={labelCls}>To</label>
                  <select id="link-target" className={inputCls} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                    <option value="">Choose an item…</option>
                    {options.map((o) => (
                      <option key={o.id} value={o.id}>{o.title} ({typeLabel(o.type)})</option>
                    ))}
                  </select>
                </div>
                <button type="submit" className={btnPrimary} disabled={linkMut.isPending}>
                  {linkMut.isPending ? 'Linking…' : 'Create link'}
                </button>
              </form>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

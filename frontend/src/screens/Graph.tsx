import { Suspense, lazy, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useGraph, useItems } from '../api/hooks';
import { RELATIONS } from '../components/LinkManager';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar, ToolbarField } from '../components/States';
import { badgeCls, btnGhost, btnPrimary, cardCls, inputCls, labelCls, listCls, sectionHeadingCls } from '../components/ui';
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
    const seen = new Map<string, { id: string; title: string; type: string; parentId?: string | null }>();
    for (const n of nodes) seen.set(n.id, n);
    for (const item of [...(tasksQ.data?.items ?? []), ...(notesQ.data?.items ?? []), ...(projectsQ.data?.items ?? [])]) {
      if (!seen.has(item.id)) seen.set(item.id, { id: item.id, title: item.title || '(untitled)', type: item.type, parentId: item.parentId });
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
      <PageHeader title="Graph" />
      <Toast message={message} onDismiss={() => setMessage(null)} />
      <Toolbar ariaLabel="Graph filters">
        <div className="flex rounded-md border border-zinc-300 dark:border-zinc-700" role="group" aria-label="Graph view">
            <button
              type="button"
              aria-pressed={view === 'graph'}
              className={`px-3 py-2 text-sm ${view === 'graph' ? 'bg-amber-700 text-white' : ''}`}
              onClick={() => setView('graph')}
            >
              Graph
            </button>
            <button
              type="button"
              aria-pressed={view === 'list'}
              className={`px-3 py-2 text-sm ${view === 'list' ? 'bg-amber-700 text-white' : ''}`}
              onClick={() => setView('list')}
            >
              List
            </button>
        </div>

        <ToolbarField grow label="Root item" htmlFor="graph-root">
          <select id="graph-root" className={inputCls} value={root} onChange={(e) => { setRoot(e.target.value); setSelectedId(e.target.value || null); }}>
            <option value="">Whole workspace (bounded)</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.title} ({typeLabel(o.type)})</option>
            ))}
          </select>
        </ToolbarField>
        <ToolbarField grow label="Depth" htmlFor="graph-depth">
          <select id="graph-depth" className={inputCls} value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
            <option value={1}>1 step</option>
            <option value={2}>2 steps</option>
            <option value={3}>3 steps (max)</option>
          </select>
        </ToolbarField>
        <ToolbarField grow label="Item type" htmlFor="graph-type">
          <select id="graph-type" className={inputCls} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All types</option>
            {Object.values(typeRegistry).map((t) => (
              <option key={t.type} value={t.type}>{t.label}</option>
            ))}
          </select>
        </ToolbarField>
        <ToolbarField grow label="Relation" htmlFor="graph-relation">
          <select id="graph-relation" className={inputCls} value={relationFilter} onChange={(e) => setRelationFilter(e.target.value)}>
            <option value="">All relations</option>
            {RELATIONS.map((r) => (
              <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
            ))}
            <option value="attachment">attachment</option>
          </select>
        </ToolbarField>
      </Toolbar>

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
        <div className="space-y-4">
          {graphQuery.data?.truncated ? (
            <p role="status" className="rounded-md border border-amber-500/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              Showing part of the graph (200 items / 500 links maximum). Pick a root item or filter by type.
            </p>
          ) : null}

          {view === 'graph' ? (
            <Suspense fallback={<LoadingState label="Loading graph visualization" />}>
              <GraphCanvas data={graphQuery.data ?? { nodes: [], edges: [], truncated: false }} selectedId={selectedId} onSelect={(id) => setSelectedId(id)} />
            </Suspense>
          ) : null}

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <section aria-label="Graph items" className={`${cardCls} p-3`}>
              <h2 className={`${sectionHeadingCls} mb-2`}>Items ({nodes.length})</h2>
              <ul className={`${listCls} divide-y divide-zinc-200 dark:divide-zinc-800`}>
                {nodes.map((n) => (
                  <li key={n.id} className={`flex min-h-11 items-center gap-2 px-3 py-2 md:min-h-9 ${selectedId === n.id ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`}>
                    <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium" onClick={() => setSelectedId(n.id)} aria-pressed={selectedId === n.id}>
                      {n.title || '(untitled)'}
                    </button>
                    <span className={`${badgeCls} hidden shrink-0 sm:inline-flex`}>{typeLabel(n.type)}</span>
                    <span className="flex shrink-0 gap-2">
                      <button type="button" className={`${btnGhost} px-2 py-1 text-xs`} onClick={() => expand(n.id)} aria-label={`Expand neighborhood around ${n.title}`}>
                        Expand
                      </button>
                      <button type="button" className={`${btnGhost} px-2 py-1 text-xs`} onClick={() => navigate(routeForItem(n.type, n.id, n.parentId))} aria-label={`Open ${n.title}`}>
                        Open
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
              {selectedNode ? (
                <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-300" role="status">
                  Selected: <span className="font-medium">{selectedNode.title}</span> ({typeLabel(selectedNode.type)})
                </p>
              ) : null}
            </section>

            <section aria-label="Typed links" className={`${cardCls} p-3`}>
              <h2 className={`${sectionHeadingCls} mb-2`}>Typed links ({edges.length})</h2>
              {edges.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">No links match. Create one below.</p>
              ) : (
                <ul className={`${listCls} divide-y divide-zinc-200 dark:divide-zinc-800`}>
                  {edges.map((e) => (
                    <li key={e.id} className="flex min-h-11 items-center gap-2 px-3 py-2 text-sm md:min-h-9">
                      <span className="font-medium">{titleOf(e.source)}</span>{' '}
                      <span className={badgeCls}>{e.relation.replace(/_/g, ' ')}</span>{' '}
                      <span className="font-medium">{titleOf(e.target)}</span>
                    </li>
                  ))}
                </ul>
              )}

              <form onSubmit={submitLink} className="mt-4 space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                <h3 className={sectionHeadingCls}>Create a link</h3>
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

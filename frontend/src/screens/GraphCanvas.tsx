import { useEffect, useRef, useState } from 'react';
import type { GraphData } from '../api/types';

const TYPE_COLORS: Record<string, string> = {
  task: '#b45309',
  note: '#2563eb',
  project: '#059669',
  decision: '#7c3aed',
  journal: '#db2777',
  bookmark: '#0891b2',
  document: '#64748b',
  habit: '#ea580c',
  goal: '#dc2626',
  expense: '#65a30d',
  learning: '#4f46e5',
  event: '#9333ea',
  inbox: '#a16207',
};

/** Short label for a graph node: long titles are cut to one line so
 * neighbouring labels cannot grow into each other. The full title stays
 * in the accessible list beside the graph. */
export function graphNodeLabel(title: string): string {
  const t = title.trim();
  if (t.length <= 32) return t;
  return `${t.slice(0, 31).trimEnd()}\u2026`;
}

export default function GraphCanvas({
  data,
  selectedId,
  onSelect,
}: {
  data: GraphData;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<{ destroy: () => void; $id: (id: string) => { addClass: (c: string) => unknown; removeClass: (c: string) => unknown } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    let cancelled = false;
    let cy: typeof cyRef.current = null;
    (async () => {
      try {
        const cytoscape = (await import('cytoscape')).default;
        if (cancelled || !containerRef.current) return;
        const elements = [
          ...data.nodes.map((n) => ({
            data: { id: n.id, label: graphNodeLabel(n.title), kind: n.type },
          })),
          ...data.edges
            .filter((e) => data.nodes.some((n) => n.id === e.source) && data.nodes.some((n) => n.id === e.target))
            .map((e) => ({ data: { id: e.id, source: e.source, target: e.target, label: e.relation } })),
        ];
        const instance = cytoscape({
          container: containerRef.current,
          elements,
          style: [
            {
              selector: 'node',
              style: {
                label: 'data(label)',
                'background-color': (node: { data: (k: string) => string }) => TYPE_COLORS[node.data('kind')] ?? '#71717a',
                color: '#18181b',
                'font-size': 11,
                'text-max-width': 90 as never,
                'text-wrap': 'ellipsis',
                'text-valign': 'bottom',
                'text-outline-color': '#ffffff',
                'text-outline-width': 2,
                width: 22,
                height: 22,
              },
            },
            {
              selector: 'node:selected',
              style: { 'border-width': 3, 'border-color': '#f59e0b' },
            },
            {
              selector: 'edge',
              style: {
                width: 1.5,
                'line-color': '#a1a1aa',
                'target-arrow-color': '#a1a1aa',
                'target-arrow-shape': 'triangle',
                'curve-style': 'bezier',
              },
            },
          ],
          layout: { name: 'cose', animate: false, padding: 96, nodeRepulsion: 32000, idealEdgeLength: 210, nodeOverlap: 90 },
        });
        cy = instance as typeof cyRef.current;
        cyRef.current = cy;
        instance.on('tap', 'node', (event: { target: { id: () => string } }) => {
          onSelectRef.current(event.target.id());
        });
      } catch {
        if (!cancelled) setError('The visual graph could not start here. The list below has the same information.');
      }
    })();
    return () => {
      cancelled = true;
      cy?.destroy();
      cyRef.current = null;
    };
    // Rebuild when the visible graph changes.
  }, [data]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !selectedId) return;
    try {
      cy.$id(selectedId).addClass('selected');
    } catch {
      /* node may not be in this view */
    }
  }, [selectedId, data]);

  if (error) {
    return (
      <div role="alert" className="rounded-lg border border-amber-500/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        {error}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={`Knowledge graph with ${data.nodes.length} items and ${data.edges.length} typed links. Use the item list below to navigate by keyboard.`}
      className="h-[420px] w-full rounded-lg border border-zinc-200 bg-white lg:h-[calc(100dvh-280px)] dark:border-zinc-800 dark:bg-zinc-900"
    />
  );
}

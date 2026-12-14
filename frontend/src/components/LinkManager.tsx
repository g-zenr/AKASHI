import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { qk } from '../api/hooks';
import type { Item } from '../api/types';
import { errorMessage } from '../lib/format';
import { btnGhost, btnPrimary, inputCls, labelCls } from './ui';

export const RELATIONS = ['related', 'references', 'depends_on', 'supersedes'] as const;

export function routeForType(type: string): string {
  switch (type) {
    case 'task': return '/tasks';
    case 'note': return '/notes';
    case 'project': return '/projects';
    case 'inbox': return '/inbox';
    default: return '/search';
  }
}

export function LinkManager({
  wsId,
  itemId,
  targets,
  fixedRelation,
  heading = 'Links',
  onOpenItem,
}: {
  wsId: string;
  itemId: string;
  targets: Item[];
  fixedRelation?: string;
  heading?: string;
  onOpenItem?: (item: Item) => void;
}) {
  const qc = useQueryClient();
  const linksQuery = useQuery({
    queryKey: qk.links(wsId, itemId),
    queryFn: () => api.listLinks(wsId, itemId),
    enabled: Boolean(wsId && itemId),
  });
  const [targetId, setTargetId] = useState('');
  const [relation, setRelation] = useState(fixedRelation ?? 'related');
  const [label, setLabel] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const byId = new Map(targets.map((t) => [t.id, t]));
  const titleOf = (id: string) => byId.get(id)?.title || id.slice(0, 8);

  const invalidate = () => void qc.invalidateQueries({ queryKey: qk.links(wsId, itemId) });

  const createMut = useMutation({
    mutationFn: () =>
      api.createLink(wsId, {
        sourceId: itemId,
        targetId,
        relation: fixedRelation ?? relation,
        label: label.trim() || null,
      }),
    onSuccess: () => {
      setMsg('Link added.');
      setLabel('');
      invalidate();
    },
    onError: (e) => setMsg(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (linkId: string) => api.deleteLink(wsId, linkId),
    onSuccess: () => {
      setMsg('Link removed.');
      invalidate();
    },
    onError: (e) => setMsg(errorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!targetId) {
      setMsg('Choose an item to link.');
      return;
    }
    createMut.mutate();
  };

  const available = targets.filter((t) => t.id !== itemId);
  const outgoing = linksQuery.data?.outgoing ?? [];
  const incoming = linksQuery.data?.incoming ?? [];
  const shownOutgoing = fixedRelation ? outgoing.filter((l) => l.relation === fixedRelation) : outgoing;

  return (
    <section aria-label={heading} className="space-y-3">
      <h3 className="font-semibold text-zinc-900 dark:text-zinc-50">{heading}</h3>
      {linksQuery.isLoading ? <p className="text-sm text-zinc-500">Loading links…</p> : null}
      {linksQuery.isError ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">{errorMessage(linksQuery.error)}</p>
      ) : null}

      {shownOutgoing.length > 0 ? (
        <div>
          <h4 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
            {fixedRelation === 'depends_on' ? 'Depends on' : 'Outgoing links'}
          </h4>
          <ul className="mt-1.5 space-y-1.5">
            {shownOutgoing.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                <span className="min-w-0">
                  <span className="font-medium text-zinc-800 dark:text-zinc-100">{titleOf(l.targetId)}</span>{' '}
                  <span className="text-zinc-500 dark:text-zinc-400">
                    ({l.relation.replace(/_/g, ' ')}{l.label ? ` · ${l.label}` : ''})
                  </span>
                </span>
                <span className="flex shrink-0 gap-1">
                  {onOpenItem && byId.get(l.targetId) ? (
                    <button type="button" className={btnGhost} onClick={() => onOpenItem(byId.get(l.targetId) as Item)}>
                      Open
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={() => deleteMut.mutate(l.id)}
                    aria-label={`Remove link to ${titleOf(l.targetId)}`}
                  >
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!fixedRelation && incoming.length > 0 ? (
        <div>
          <h4 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Backlinks</h4>
          <ul className="mt-1.5 space-y-1.5">
            {incoming.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                <span className="min-w-0">
                  <span className="font-medium text-zinc-800 dark:text-zinc-100">{titleOf(l.sourceId)}</span>{' '}
                  <span className="text-zinc-500 dark:text-zinc-400">
                    ({l.relation.replace(/_/g, ' ')}{l.label ? ` · ${l.label}` : ''})
                  </span>
                </span>
                {onOpenItem && byId.get(l.sourceId) ? (
                  <button type="button" className={`${btnGhost} shrink-0`} onClick={() => onOpenItem(byId.get(l.sourceId) as Item)}>
                    Open
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!linksQuery.isLoading && shownOutgoing.length === 0 && (fixedRelation || incoming.length === 0) ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">No links yet.</p>
      ) : null}

      <form onSubmit={submit} className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <label htmlFor={`link-target-${itemId}`} className={labelCls}>
            {fixedRelation === 'depends_on' ? 'Blocked by task' : 'Link to item'}
          </label>
          <select
            id={`link-target-${itemId}`}
            className={inputCls}
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          >
            <option value="">Choose an item…</option>
            {available.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title || '(untitled)'} ({t.type})
              </option>
            ))}
          </select>
        </div>
        {!fixedRelation ? (
          <div>
            <label htmlFor={`link-relation-${itemId}`} className={labelCls}>Relation</label>
            <select
              id={`link-relation-${itemId}`}
              className={inputCls}
              value={relation}
              onChange={(e) => setRelation(e.target.value)}
            >
              {RELATIONS.map((r) => (
                <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </div>
        ) : null}
        <div>
          <label htmlFor={`link-label-${itemId}`} className={labelCls}>Label (optional)</label>
          <input id={`link-label-${itemId}`} className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <button type="submit" className={btnPrimary} disabled={createMut.isPending}>
          {createMut.isPending ? 'Linking…' : fixedRelation === 'depends_on' ? 'Add dependency' : 'Add link'}
        </button>
      </form>
      {msg ? (
        <p role="status" className="text-sm text-zinc-600 dark:text-zinc-300">{msg}</p>
      ) : null}
    </section>
  );
}

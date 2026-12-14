import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems } from '../api/hooks';
import type { Item } from '../api/types';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { btnGhost, btnPrimary, cardCls, inputCls, labelCls } from '../components/ui';
import { errorMessage, formatDateTime } from '../lib/format';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { registryTypes, routeForItem } from '../views/registry';

/** Conversion targets the server accepts without extra required fields. */
const CONVERTIBLE = new Set(['task', 'note', 'project', 'journal', 'decision', 'habit', 'goal', 'learning']);

function InboxRow({
  item,
  timezone,
  onConvert,
  converting,
  onDelete,
}: {
  item: Item;
  timezone: string;
  onConvert: (item: Item, type: string) => void;
  converting: string | null;
  onDelete: (item: Item) => void;
}) {
  const [type, setType] = useState('task');
  const options = registryTypes.filter((t) => CONVERTIBLE.has(t.type));
  return (
    <li className={`${cardCls} px-4 py-3`}>
      <p className="font-medium text-zinc-900 dark:text-zinc-50">{item.title || '(untitled)'}</p>
      {item.body ? <p className="mt-1 whitespace-pre-line text-sm text-zinc-600 dark:text-zinc-300">{item.body}</p> : null}
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Captured {formatDateTime(item.createdAt, timezone)}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor={`convert-${item.id}`} className={labelCls}>Convert to</label>
          <select id={`convert-${item.id}`} className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
            {options.map((o) => (
              <option key={o.type} value={o.type}>{o.singular}</option>
            ))}
          </select>
        </div>
        <button type="button" className={btnPrimary} disabled={converting === item.id} onClick={() => onConvert(item, type)}>
          {converting === item.id ? 'Converting…' : 'Convert'}
        </button>
        <button type="button" className={btnGhost} onClick={() => onDelete(item)}>
          Delete
        </button>
      </div>
    </li>
  );
}

export default function Inbox() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const invalidate = useInvalidateItems();
  const itemsQuery = useItems(workspaceId, 'inbox', { limit: 100 });
  const [showForm, setShowForm] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [converted, setConverted] = useState<Item | null>(null);
  const [lastDeleted, setLastDeleted] = useState<Item | null>(null);

  const createMut = useMutation({
    mutationFn: (values: ItemFormValues) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'inbox', {
        title: values.title,
        body: values.body,
        data: {},
        status: 'captured',
        priority: values.priority || null,
        pinned: values.pinned,
        dueDate: values.dueDate || null,
        startDate: values.startDate || null,
        tags: values.tags,
      });
    },
    onSuccess: () => {
      if (workspaceId) invalidate(workspaceId, 'inbox');
      setShowForm(false);
      setMessage('Captured to your inbox.');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const convertMut = useMutation({
    mutationFn: ({ item, type }: { item: Item; type: string }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.convertInbox(workspaceId, item.id, type, item.version);
    },
    onSuccess: (result, vars) => {
      setConverted(result);
      setMessage(`Converted “${vars.item.title || 'item'}” to a ${result.type || vars.type}.`);
      if (workspaceId) {
        invalidate(workspaceId, 'inbox');
        invalidate(workspaceId);
      }
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'inbox', item.id, item.version);
    },
    onSuccess: (_r, item) => {
      setLastDeleted(item);
      setMessage(`Deleted “${item.title || 'item'}”.`);
      if (workspaceId) invalidate(workspaceId, 'inbox');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'inbox', item.id, item.version + 1);
    },
    onSuccess: () => {
      setLastDeleted(null);
      setMessage('Restored to your inbox.');
      if (workspaceId) invalidate(workspaceId, 'inbox');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !itemsQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Inbox"
        description="Capture first, classify later. Converting makes a task, note, or project once — converting again returns the same item."
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close capture' : 'Capture'}
          </button>
        }
      />
      {message ? (
        <div role="status" className="mb-4 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          <span>{message}</span>{' '}
          {converted ? (
            <Link to={routeForItem(converted.type, converted.id)} className="font-medium text-amber-700 hover:underline dark:text-amber-400">
              Open converted item
            </Link>
          ) : null}{' '}
          {lastDeleted ? (
            <button type="button" className="font-medium text-amber-700 hover:underline dark:text-amber-400" onClick={() => restoreMut.mutate(lastDeleted)}>
              Undo delete
            </button>
          ) : null}
        </div>
      ) : null}
      {showForm ? (
        <section aria-label="Capture to inbox" className={`${cardCls} mb-5 p-4`}>
          <ItemForm
            defaultStatus="captured"
            statuses={['captured', 'processed']}
            submitLabel="Capture to inbox"
            isPending={createMut.isPending}
            onSubmit={(v) => createMut.mutate(v)}
          />
        </section>
      ) : null}
      {itemsQuery.isLoading ? (
        <LoadingState label="Loading inbox" />
      ) : itemsQuery.isError ? (
        <ErrorState message={errorMessage(itemsQuery.error)} onRetry={() => void itemsQuery.refetch()} />
      ) : (itemsQuery.data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="Inbox zero"
          message="Nothing waiting. Capture a thought with the Capture button or press C anywhere."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              Capture something
            </button>
          }
        />
      ) : (
        <ul className="space-y-3">
          {(itemsQuery.data?.items ?? []).map((item) => (
            <InboxRow
              key={item.id}
              item={item}
              timezone={tz}
              converting={convertMut.isPending ? convertMut.variables?.item.id ?? null : null}
              onConvert={(i, type) => convertMut.mutate({ item: i, type })}
              onDelete={(i) => deleteMut.mutate(i)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems } from '../api/hooks';
import type { Item } from '../api/types';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast } from '../components/States';
import { btnGhost, btnPrimary, cardCls, listCls } from '../components/ui';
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
  const selectCls =
    'min-h-11 w-auto rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm text-zinc-900 md:min-h-9 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
  return (
    <li className="px-3 py-2">
      <div className="flex min-h-11 items-center gap-2 md:min-h-9">
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">{item.title || '(untitled)'}</p>
        <span className="hidden shrink-0 text-xs text-zinc-500 min-[640px]:block dark:text-zinc-400">{formatDateTime(item.createdAt, timezone)}</span>
      </div>
      {item.body ? <p className="truncate text-sm text-zinc-600 dark:text-zinc-300">{item.body}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label htmlFor={`convert-${item.id}`} className="shrink-0 text-sm text-zinc-600 dark:text-zinc-300">Convert to</label>
        <select id={`convert-${item.id}`} className={selectCls} value={type} onChange={(e) => setType(e.target.value)}>
          {options.map((o) => (
            <option key={o.type} value={o.type}>{o.singular}</option>
          ))}
        </select>
        <button type="button" className={btnGhost} disabled={converting === item.id} onClick={() => onConvert(item, type)}>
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
  const itemsQuery = useItems(workspaceId, 'inbox', { limit: 100, status: 'captured' });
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
    onSuccess: (deleted) => {
      setLastDeleted(deleted);
      setMessage(`Deleted “${deleted.title || 'item'}”.`);
      if (workspaceId) invalidate(workspaceId, 'inbox');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'inbox', item.id, item.version);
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
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close capture' : 'Capture'}
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setConverted(null); setLastDeleted(null); }}
        onUndo={lastDeleted ? () => restoreMut.mutate(lastDeleted) : undefined}
      >
        {converted ? (
          <>
            {' '}
            <Link to={routeForItem(converted.type, converted.id)} className="font-medium text-amber-300 underline dark:text-amber-700">
              Open converted item
            </Link>
          </>
        ) : null}
      </Toast>
      {showForm ? (
        <section aria-label="Capture to inbox" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <ItemForm
            defaultStatus="captured"
            statuses={['captured']}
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
          message="Nothing waiting. Capture a thought to get started."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              Capture something
            </button>
          }
        />
      ) : (
        <ListDetail
          hasSelection={false}
          onBack={() => undefined}
          list={
        <ul className={`${listCls} h-full divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800`} aria-label="Inbox">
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
          }
          detail={null}
        />
      )}
    </div>
  );
}

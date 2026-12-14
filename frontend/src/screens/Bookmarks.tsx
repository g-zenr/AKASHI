import { useMutation } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import type { Item, ItemInput } from '../api/types';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { LinkManager } from '../components/LinkManager';
import { ConfirmDialog } from '../components/Dialog';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar, ToolbarField } from '../components/States';
import { badgeCls, btnDanger, btnGhost, btnPrimary, cardCls, inputCls, labelCls, listCls, sectionHeadingCls } from '../components/ui';
import { errorMessage } from '../lib/format';
import { isSafeUrl, normalizeUrlForDuplicate, urlHost, validateSafeUrl } from '../lib/urls';
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItemObject } from '../views/registry';

function BookmarkFields({
  initialUrl,
  url,
  setUrl,
}: {
  initialUrl?: string;
  url: string;
  setUrl: (v: string) => void;
}) {
  void initialUrl;
  const fid = useId().replace(/:/g, '');
  return (
    <div>
      <label htmlFor={`${fid}-url`} className={labelCls}>URL</label>
      <input
        id={`${fid}-url`}
        className={inputCls}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://example.com/article"
        inputMode="url"
      />
    </div>
  );
}

export default function Bookmarks() {
  const { workspaceId } = useWorkspace();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<Item | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [q, setQ] = useState('');
  const [urlText, setUrlText] = useState('');
  const [dupWarning, setDupWarning] = useState<string | null>(null);
  const [pending, setPending] = useState<{ values: ItemFormValues; url: string; editing: Item | null } | null>(null);

  const bookmarksQuery = useItems(workspaceId, 'bookmarks', { limit: 100 });
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const tasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const notesQuery = useItems(workspaceId, 'notes', { limit: 100 });
  const bookmarks = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (bookmarksQuery.data?.items ?? []).filter(
      (b) => !needle || `${b.title} ${b.body} ${String(b.data.url ?? '')}`.toLowerCase().includes(needle),
    );
  }, [bookmarksQuery.data, q]);
  const selected = (bookmarksQuery.data?.items ?? []).find((b) => b.id === selectedId) ?? null;
  const projects = (projectsQuery.data?.items ?? []).map((p) => ({ id: p.id, name: p.title || p.id }));
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.name ?? null;

  const toInput = (values: ItemFormValues, url: string, base: Record<string, unknown>): ItemInput => ({
    title: values.title,
    body: values.body,
    status: values.status,
    priority: values.priority || null,
    pinned: values.pinned,
    projectId: values.projectId || null,
    tags: values.tags,
    data: { ...base, url },
  });

  const createMut = useMutation({
    mutationFn: (input: ItemInput) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.createItem(workspaceId, 'bookmarks', input);
    },
    onSuccess: (created) => {
      if (workspaceId) invalidate(workspaceId, 'bookmarks');
      setUndoItem(null);
      setShowForm(false);
      setDupWarning(null);
      setPending(null);
      setSelectedId(created.id);
      setMessage(`Bookmark “${created.title}” saved.`);
    },
    onError: (e) => setFormError(errorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: ({ item, input }: { item: Item; input: ItemInput }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchItem(workspaceId, 'bookmarks', item.id, { ...input, version: item.version });
    },
    onSuccess: (updated) => {
      if (workspaceId) updateCached(workspaceId, 'bookmarks', updated);
      setDupWarning(null);
      setPending(null);
      setMessage(`Saved “${updated.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'bookmarks');
    },
    onError: (e) => setFormError(errorMessage(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'bookmarks', item.id, item.version);
    },
    onSuccess: (r, item) => {
      setConfirmDelete(false);
      setSelectedId(null);
      setUndoItem(r);
      setMessage(`Deleted “${item.title}”. Find it in Trash to restore.`);
      if (workspaceId) invalidate(workspaceId, 'bookmarks');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'bookmarks', item.id, item.version);
    },
    onSuccess: (restored) => {
      setUndoItem(null);
      setMessage(`Restored “${restored.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'bookmarks');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const handleSave = (values: ItemFormValues, url: string, editing: Item | null, confirmed = false) => {
    const checked = validateSafeUrl(url);
    if ('error' in checked) {
      setFormError(checked.error);
      setDupWarning(null);
      return;
    }
    setFormError(null);
    const normalized = normalizeUrlForDuplicate(checked.url);
    const duplicate = (bookmarksQuery.data?.items ?? []).find(
      (b) =>
        b.id !== editing?.id &&
        typeof b.data.url === 'string' &&
        normalizeUrlForDuplicate(b.data.url) === normalized,
    );
    if (duplicate && !confirmed) {
      setPending({ values, url: checked.url, editing });
      setDupWarning(`A bookmark with this URL already exists: “${duplicate.title || '(untitled)'}”. Save anyway?`);
      return;
    }
    const input = toInput(values, checked.url, editing?.data ?? {});
    if (editing) patchMut.mutate({ item: editing, input });
    else createMut.mutate(input);
  };

  const saveAnyway = () => {
    if (!pending) return;
    handleSave(pending.values, pending.url, pending.editing, true);
  };

  if (!workspaceId && !bookmarksQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Bookmarks"
        actions={
          <button
            type="button"
            className={btnPrimary}
            onClick={() => {
              setShowForm((s) => !s);
              setUrlText('');
              setFormError(null);
              setDupWarning(null);
            }}
          >
            {showForm ? 'Close' : 'New bookmark'}
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoItem(null); }}
        onUndo={undoItem ? () => restoreMut.mutate(undoItem) : undefined}
      />

      <Toolbar ariaLabel="Bookmark filters">
        <ToolbarField label="Search bookmarks" htmlFor="bookmark-search">
          <input id="bookmark-search" className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, description, or URL…" />
        </ToolbarField>
      </Toolbar>

      {dupWarning ? (
        <div role="alert" className="mb-4 rounded-lg border border-amber-500/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <p>{dupWarning}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" className={btnPrimary} onClick={saveAnyway}>
              Save anyway
            </button>
            <button type="button" className={btnGhost} onClick={() => { setDupWarning(null); setPending(null); }}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {formError ? (
        <p role="alert" className="mb-4 text-sm text-red-600 dark:text-red-400">{formError}</p>
      ) : null}

      {showForm ? (
        <section aria-label="New bookmark" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New bookmark</h2>
          <ItemForm
            defaultStatus="unread"
            statuses={['unread', 'reading', 'saved']}
            projects={projects}
            submitLabel="Save bookmark"
            isPending={createMut.isPending}
            onSubmit={(v) => handleSave(v, urlText, null)}
          >
            <BookmarkFields url={urlText} setUrl={(v) => { setUrlText(v); setDupWarning(null); }} />
          </ItemForm>
        </section>
      ) : null}

      {bookmarksQuery.isLoading ? (
        <LoadingState label="Loading bookmarks" />
      ) : bookmarksQuery.isError ? (
        <ErrorState message={errorMessage(bookmarksQuery.error)} onRetry={() => void bookmarksQuery.refetch()} />
      ) : bookmarks.length === 0 ? (
        <EmptyState
          title="No bookmarks yet"
          message="Save a link you want to keep. Duplicate URLs warn before saving twice."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New bookmark
            </button>
          }
        />
      ) : (
        <ListDetail
          hasSelection={Boolean(selected)}
          onBack={() => setSelectedId(null)}
          backLabel="Back to bookmarks"
          list={
          <ul className={`${listCls} h-full divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800`} aria-label="Bookmarks">
            {bookmarks.map((b) => {
              const url = typeof b.data.url === 'string' ? b.data.url : '';
              const safe = isSafeUrl(url);
              return (
                <li key={b.id} className={`flex min-h-11 items-center gap-2 px-3 py-2 md:min-h-9 ${selectedId === b.id ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`} aria-current={selectedId === b.id ? 'true' : undefined}>
                  <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium text-zinc-900 dark:text-zinc-50" onClick={() => { setSelectedId(b.id); setUrlText(url); }}>
                    {b.title || '(untitled)'}
                  </button>
                  <span className="max-w-28 truncate text-xs text-zinc-500 min-[640px]:max-w-40 dark:text-zinc-400">{urlHost(url) || ''}</span>
                  {b.status && b.status !== 'unread' ? <span className={`${badgeCls} hidden sm:inline-flex`}>{b.status}</span> : null}
                  {projectName(b.projectId) ? <span className={`${badgeCls} hidden md:inline-flex`}>{projectName(b.projectId)}</span> : null}
                  {safe ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 text-sm font-medium text-amber-700 underline dark:text-amber-400"
                      aria-label={`Open ${b.title || 'bookmark'} in a new tab`}
                    >
                      Open
                    </a>
                  ) : (
                    <span className="shrink-0 text-xs font-medium text-red-600 dark:text-red-400">Unsafe link</span>
                  )}
                </li>
              );
            })}
          </ul>
          }
          detail={selected ? (
            <section aria-label="Bookmark details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled bookmark)'}</h2>
                <p className="mt-1 truncate text-sm text-zinc-500 dark:text-zinc-400">
                  {typeof selected.data.url === 'string' ? selected.data.url : 'No URL saved'}
                </p>
              </div>
              <BookmarkEditForm
                key={`${selected.id}-${selected.version}`}
                item={selected}
                projects={projects}
                isPending={patchMut.isPending}
                onSubmit={(v, url) => handleSave(v, url, selected)}
              />
              <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
                Delete bookmark
              </button>
              {workspaceId ? (
                <LinkManager
                  wsId={workspaceId}
                  itemId={selected.id}
                  targets={[...(projectsQuery.data?.items ?? []), ...(tasksQuery.data?.items ?? []), ...(notesQuery.data?.items ?? [])]}
                  heading="Links"
                  onOpenItem={(i) => navigate(routeForItemObject(i))}
                />
              ) : null}
            </section>
          ) : null}
        />
      )}

      <ConfirmDialog
        open={confirmDelete && Boolean(selected)}
        title="Delete this bookmark?"
        message={`“${selected?.title ?? ''}” will move to Trash. You can restore it from Trash.`}
        confirmLabel="Delete bookmark"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => selected && deleteMut.mutate(selected)}
      />
    </div>
  );
}

function BookmarkEditForm({
  item,
  projects,
  isPending,
  onSubmit,
}: {
  item: Item;
  projects: { id: string; name: string }[];
  isPending?: boolean;
  onSubmit: (values: ItemFormValues, url: string) => void;
}) {
  const [url, setUrl] = useState(typeof item.data.url === 'string' ? item.data.url : '');
  return (
    <ItemForm
      initialItem={item}
      defaultStatus="unread"
      statuses={['unread', 'reading', 'saved']}
      projects={projects}
      submitLabel="Save changes"
      isPending={isPending}
      onSubmit={(v) => onSubmit(v, url)}
    >
      <BookmarkFields initialUrl={url} url={url} setUrl={setUrl} />
    </ItemForm>
  );
}

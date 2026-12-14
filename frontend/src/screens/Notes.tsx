import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { qk, useInvalidateItems, useItems, useUpdateCachedItem } from '../api/hooks';
import { ApiError, isRecord, type Item } from '../api/types';
import { ConfirmDialog } from '../components/Dialog';
import { ItemForm, type ItemFormValues } from '../components/ItemForm';
import { ItemList } from '../components/ItemList';
import { LinkManager } from '../components/LinkManager';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar, ToolbarField, VersionConflictBanner } from '../components/States';
import { btnDanger, btnGhost, btnPrimary, cardCls, inputCls, labelCls, sectionHeadingCls } from '../components/ui';
import { errorMessage, formatDateTime } from '../lib/format';
import { useSelectedId } from '../lib/useSelectedId';
import { submitItemMutation } from '../offline/client';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItemObject } from '../views/registry';

const NoteEditor = lazy(() => import('./NoteEditor'));

interface Draft {
  content: unknown;
  text: string;
  title: string;
  baseVersion: number;
}

const draftKey = (id: string) => `akashi-draft:${id}`;

function readDraft(note: Item): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(note.id));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    return {
      content: parsed.content ?? null,
      text: typeof parsed.text === 'string' ? parsed.text : '',
      title: typeof parsed.title === 'string' ? parsed.title : note.title,
      baseVersion: typeof parsed.baseVersion === 'number' ? parsed.baseVersion : note.version,
    };
  } catch {
    return null;
  }
}

function docFromText(text: string): unknown {
  const paras = text.split(/\n{2,}/).filter((p) => p.trim() !== '');
  return {
    type: 'doc',
    content: (paras.length ? paras : ['']).map((p) => ({
      type: 'paragraph',
      content: p ? [{ type: 'text', text: p }] : [],
    })),
  };
}

function initialContent(note: Item): unknown {
  const c = note.data?.content;
  return isRecord(c) && c.type === 'doc' ? c : docFromText(note.body);
}

type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'queued' | 'conflict' | 'error';

function NoteDetail({
  note,
  wsId,
  timezone,
  targets,
  projects,
  onUpdated,
  onDeleted,
  onOpenItem,
}: {
  note: Item;
  wsId: string;
  timezone: string;
  targets: Item[];
  projects: { id: string; name: string }[];
  onUpdated: (item: Item) => void;
  onDeleted: (item: Item) => void;
  onOpenItem: (item: Item) => void;
}) {
  const qc = useQueryClient();
  const invalidate = useInvalidateItems();
  const [title, setTitle] = useState(() => readDraft(note)?.title ?? note.title);
  const [tagsText, setTagsText] = useState(() => note.tags.join(', '));
  const [content, setContent] = useState<unknown>(() => readDraft(note)?.content ?? initialContent(note));
  const [plainText, setPlainText] = useState(() => readDraft(note)?.text ?? note.body);
  const [version, setVersion] = useState(note.version);
  const [status, setStatus] = useState<SaveStatus>(() => (readDraft(note) ? 'dirty' : 'idle'));
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [conflictCurrent, setConflictCurrent] = useState<Item | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  const [recovered, setRecovered] = useState<boolean>(() => readDraft(note) !== null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [restoreRev, setRestoreRev] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(note.projectId ?? '');

  const contentRef = useRef(content);
  const textRef = useRef(plainText);
  const titleRef = useRef(title);
  const versionRef = useRef(version);
  const timers = useRef<number | undefined>(undefined);

  useEffect(() => {
    contentRef.current = content;
    textRef.current = plainText;
    titleRef.current = title;
    versionRef.current = version;
  }, [content, plainText, title, version]);

  const revisionsQuery = useQuery({
    queryKey: qk.revisions(wsId, note.id),
    queryFn: () => api.listRevisions(wsId, note.id),
    enabled: Boolean(wsId && note.id),
  });

  const persistDraft = (baseVersion: number) => {
    try {
      localStorage.setItem(
        draftKey(note.id),
        JSON.stringify({ content: contentRef.current, text: textRef.current, title: titleRef.current, baseVersion }),
      );
    } catch {
      /* ignore */
    }
  };
  const clearDraft = () => {
    try {
      localStorage.removeItem(draftKey(note.id));
    } catch {
      /* ignore */
    }
  };

  const saveNow = async (versionOverride?: number) => {
    const useVersion = versionOverride ?? versionRef.current;
    setStatus('saving');
    setError(null);
    try {
      const result = await submitItemMutation({
        workspaceId: wsId,
        collection: 'notes',
        type: 'note',
        op: 'update',
        id: note.id,
        baseVersion: useVersion,
        baseItem: { ...note, version: useVersion },
        patch: {
          title: titleRef.current,
          body: textRef.current,
          data: { ...note.data, format: 'tiptap', content: contentRef.current },
        },
      });
      const updated = result.item;
      setVersion(updated.version);
      versionRef.current = updated.version;
      setConflictCurrent(null);
      setRecovered(false);
      clearDraft();
      setStatus(result.queued ? 'queued' : 'saved');
      setSavedAt(new Date().toLocaleTimeString());
      onUpdated(updated);
    } catch (e) {
      if (e instanceof ApiError && e.isVersionConflict && e.currentItem) {
        setConflictCurrent(e.currentItem);
        setStatus('conflict');
        persistDraft(e.currentItem.version);
      } else {
        setStatus('error');
        setError(errorMessage(e));
        persistDraft(versionRef.current);
      }
    }
  };

  const scheduleSave = () => {
    window.clearTimeout(timers.current);
    if (conflictCurrent) return;
    timers.current = window.setTimeout(() => void saveNow(), 900);
  };

  useEffect(() => () => window.clearTimeout(timers.current), []);

  const onEditorChange = (json: unknown, text: string) => {
    contentRef.current = json;
    textRef.current = text;
    setContent(json);
    setPlainText(text);
    if (!conflictCurrent) setStatus('dirty');
    scheduleSave();
  };

  const onTitleChange = (value: string) => {
    titleRef.current = value;
    setTitle(value);
    if (!conflictCurrent) setStatus('dirty');
    scheduleSave();
  };

  const applyServerVersion = (server: Item) => {
    window.clearTimeout(timers.current);
    clearDraft();
    setTitle(server.title);
    titleRef.current = server.title;
    const c = initialContent(server);
    setContent(c);
    contentRef.current = c;
    setPlainText(server.body);
    textRef.current = server.body;
    setTagsText(server.tags.join(', '));
    setVersion(server.version);
    versionRef.current = server.version;
    setConflictCurrent(null);
    setRecovered(false);
    setStatus('idle');
    setEditorKey((k) => k + 1);
    onUpdated(server);
  };

  const discardDraft = () => {
    window.clearTimeout(timers.current);
    applyServerVersion(note);
  };

  const patchMut = useMutation({
    mutationFn: (patch: { pinned?: boolean; tags?: string[]; projectId?: string | null }) =>
      submitItemMutation({
        workspaceId: wsId, collection: 'notes', type: 'note', op: 'update', id: note.id,
        baseVersion: versionRef.current, baseItem: { ...note, version: versionRef.current }, patch,
      }),
    onSuccess: (result) => {
      const updated = result.item;
      setVersion(updated.version);
      versionRef.current = updated.version;
      onUpdated(updated);
      setMessage(result.queued ? 'Saved on this device — pending sync.' : 'Saved.');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.isVersionConflict && e.currentItem) {
        setConflictCurrent(e.currentItem);
        setStatus('conflict');
        persistDraft(e.currentItem.version);
      } else setMessage(errorMessage(e));
    },
  });

  const deleteMut = useMutation({
    mutationFn: () =>
      submitItemMutation({
        workspaceId: wsId, collection: 'notes', type: 'note', op: 'delete', id: note.id,
        baseVersion: versionRef.current, baseItem: { ...note, version: versionRef.current }, patch: {},
      }),
    onSuccess: (result) => onDeleted(result.item),
    onError: (e) => setMessage(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (revId: string) => api.restoreRevision(wsId, note.id, revId),
    onSuccess: (updated) => {
      setRestoreRev(null);
      setMessage(`Restored version ${updated.version}.`);
      void qc.invalidateQueries({ queryKey: qk.revisions(wsId, note.id) });
      applyServerVersion(updated);
      invalidate(wsId, 'notes');
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const saveTags = (e: FormEvent) => {
    e.preventDefault();
    const tags = tagsText.split(',').map((t) => t.trim()).filter(Boolean);
    patchMut.mutate({ tags });
  };

  const statusText =
    status === 'saving'
      ? 'Saving…'
      : status === 'dirty'
        ? 'Unsaved changes — autosaves shortly'
        : status === 'queued'
          ? 'Saved on this device — pending sync'
          : status === 'saved'
            ? `Saved ${savedAt ?? ''}`.trim()
            : status === 'conflict'
            ? 'Conflict — your draft is preserved in this browser'
            : status === 'error'
              ? 'Save failed — your draft is preserved in this browser'
              : 'All changes saved';

  return (
    <section aria-label="Note details" className="space-y-4">
      <div>
        <label htmlFor="note-title" className={labelCls}>Title</label>
        <input
          id="note-title"
          className={inputCls}
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="Note title"
        />
        <p role="status" className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">{statusText}</p>
        {error ? (
          <p role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">{error}</p>
        ) : null}
        {message ? (
          <p role="status" className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{message}</p>
        ) : null}
      </div>

      {conflictCurrent ? (
        <VersionConflictBanner
          current={conflictCurrent}
          busy={status === 'saving'}
          onUseServer={() => applyServerVersion(conflictCurrent)}
          onKeepMine={() => void saveNow(conflictCurrent.version)}
        />
      ) : recovered ? (
        <div role="status" className="rounded-lg border border-amber-500/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <p className="font-semibold">Recovered an unsaved draft from this browser.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={btnGhost} onClick={() => setRecovered(false)}>
              Keep recovered draft
            </button>
            <button type="button" className={btnGhost} onClick={discardDraft}>
              Discard draft, use saved note
            </button>
          </div>
        </div>
      ) : null}

      <div>
        <span className={labelCls} id="note-body-label">Body</span>
        <Suspense fallback={<p className="text-sm text-zinc-500">Loading editor…</p>}>
          <NoteEditor key={editorKey} content={content} onChange={onEditorChange} ariaLabel="Note body" />
        </Suspense>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btnGhost}
          aria-pressed={note.pinned}
          onClick={() => patchMut.mutate({ pinned: !note.pinned })}
        >
          {note.pinned ? 'Pinned — tap to unpin' : 'Pin note'}
        </button>
        <button type="button" className={btnDanger} onClick={() => setConfirmDelete(true)}>
          Delete note
        </button>
      </div>

      <form onSubmit={saveTags} className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <label htmlFor="note-tags" className={labelCls}>Tags (comma separated)</label>
          <input id="note-tags" className={inputCls} value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="research, ideas" />
        </div>
        <button type="submit" className={btnGhost} disabled={patchMut.isPending}>Save tags</button>
      </form>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          patchMut.mutate({ projectId: projectId || null });
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="min-w-48 flex-1">
          <label htmlFor="note-project" className={labelCls}>Project</label>
          <select id="note-project" className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">No project</option>
            {projects.map((pr) => (
              <option key={pr.id} value={pr.id}>{pr.name}</option>
            ))}
          </select>
        </div>
        <button type="submit" className={btnGhost} disabled={patchMut.isPending}>Save project</button>
      </form>

      <LinkManager wsId={wsId} itemId={note.id} targets={targets} heading="Links and backlinks" onOpenItem={onOpenItem} />

      <section aria-label="Revision history">
        <h3 className={sectionHeadingCls}>Revisions</h3>
        {revisionsQuery.isLoading ? (
          <p className="mt-1 text-sm text-zinc-500">Loading revisions…</p>
        ) : revisionsQuery.isError ? (
          <p role="alert" className="mt-1 text-sm text-red-600 dark:text-red-400">{errorMessage(revisionsQuery.error)}</p>
        ) : (revisionsQuery.data?.length ?? 0) === 0 ? (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">No revisions yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {(revisionsQuery.data ?? []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                <span>
                  <span className="font-medium">Version {r.version}</span>{' '}
                  <span className="text-zinc-500 dark:text-zinc-400">
                    {r.title} · {formatDateTime(r.createdAt, timezone)}
                  </span>
                </span>
                <button type="button" className={btnGhost} onClick={() => setRestoreRev(r.id)}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this note?"
        message="This note will move to Trash. You can restore it from Trash."
        confirmLabel="Delete note"
        busy={deleteMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => deleteMut.mutate()}
      />
      <ConfirmDialog
        open={Boolean(restoreRev)}
        title="Restore this revision?"
        message="Restoring creates a new revision with the old content. Your current version stays in history."
        confirmLabel="Restore revision"
        busy={restoreMut.isPending}
        onCancel={() => setRestoreRev(null)}
        onConfirm={() => restoreRev && restoreMut.mutate(restoreRev)}
      />
    </section>
  );
}

export default function Notes() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const invalidate = useInvalidateItems();
  const updateCached = useUpdateCachedItem();
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));
  const [message, setMessage] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<Item | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setQ(qInput.trim()), 300);
    return () => window.clearTimeout(t);
  }, [qInput]);

  const listParams = useMemo(
    () => ({ ...(q ? { q } : {}), ...(pinnedOnly ? { pinned: true } : {}), limit: 100 }),
    [q, pinnedOnly],
  );
  const notesQuery = useItems(workspaceId, 'notes', listParams);
  const allNotesQuery = useItems(workspaceId, 'notes', { limit: 100 });
  const tasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });

  const notes = notesQuery.data?.items ?? [];
  const selected = notes.find((n) => n.id === selectedId) ?? (allNotesQuery.data?.items ?? []).find((n) => n.id === selectedId) ?? null;
  const targets = useMemo(
    () => [...(allNotesQuery.data?.items ?? []), ...(tasksQuery.data?.items ?? []), ...(projectsQuery.data?.items ?? [])],
    [allNotesQuery.data, tasksQuery.data, projectsQuery.data],
  );

  const createMut = useMutation({
    mutationFn: (v: ItemFormValues) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'notes', type: 'note', op: 'create',
        patch: {
          title: v.title,
          body: '',
          status: 'active',
          projectId: v.projectId || null,
          pinned: v.pinned,
          tags: v.tags,
          data: {},
        },
      });
    },
    onSuccess: (result) => {
      const created = result.item;
      if (workspaceId) updateCached(workspaceId, 'notes', created);
      if (workspaceId) invalidate(workspaceId, 'notes');
      setShowForm(false);
      setSelectedId(created.id);
      setMessage(result.queued
        ? `Note “${created.title}” saved on this device — pending sync. Start writing below.`
        : `Note “${created.title}” created. Start writing below.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const togglePinFilter = (item: Item) => {
    if (!workspaceId) return;
    void submitItemMutation({
      workspaceId, collection: 'notes', type: 'note', op: 'update', id: item.id,
      baseVersion: item.version, baseItem: item, patch: { pinned: !item.pinned },
    })
      .then((result) => {
        updateCached(workspaceId, 'notes', result.item);
        invalidate(workspaceId, 'notes');
      })
      .catch((e: unknown) => setMessage(errorMessage(e)));
  };

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return submitItemMutation({
        workspaceId, collection: 'notes', type: 'note', op: 'restore', id: item.id,
        baseVersion: item.version, baseItem: item, patch: {},
      });
    },
    onSuccess: (result) => {
      setUndoItem(null);
      setMessage('Note restored.');
      if (workspaceId) {
        updateCached(workspaceId, 'notes', result.item);
        invalidate(workspaceId, 'notes');
      }
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  if (!workspaceId && !notesQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader
        title="Notes"
        actions={
          <button type="button" className={btnPrimary} onClick={() => setShowForm((s) => !s)}>
            {showForm ? 'Close' : 'New note'}
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoItem(null); }}
        onUndo={undoItem ? () => restoreMut.mutate(undoItem) : undefined}
      />

      <Toolbar ariaLabel="Note filters">
        <ToolbarField label="Search notes" htmlFor="notes-search">
          <input id="notes-search" className={inputCls} value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search title and body…" />
        </ToolbarField>
        <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
          <input type="checkbox" className="h-5 w-5 accent-amber-700" checked={pinnedOnly} onChange={(e) => setPinnedOnly(e.target.checked)} />
          Pinned only
        </label>
      </Toolbar>

      {showForm ? (
        <section aria-label="New note" className={`${cardCls} mb-4 max-w-[640px] p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>New note</h2>
          <ItemForm
            defaultStatus="active"
            statuses={['draft', 'active']}
            projects={(projectsQuery.data?.items ?? []).map((pr) => ({ id: pr.id, name: pr.title || pr.id }))}
            showBody={false}
            submitLabel="Create note"
            isPending={createMut.isPending}
            onSubmit={(v) => createMut.mutate(v)}
          />
        </section>
      ) : null}

      {notesQuery.isLoading ? (
        <LoadingState label="Loading notes" />
      ) : notesQuery.isError ? (
        <ErrorState message={errorMessage(notesQuery.error)} onRetry={() => void notesQuery.refetch()} />
      ) : notes.length === 0 && !selected ? (
        <EmptyState
          title="No notes yet"
          message="Create your first note."
          action={
            <button type="button" className={btnPrimary} onClick={() => setShowForm(true)}>
              New note
            </button>
          }
        />
      ) : (
        <ListDetail
          hasSelection={Boolean(selected && workspaceId)}
          onBack={() => setSelectedId(null)}
          backLabel="Back to notes"
          list={
          <ItemList
            items={notes}
            timezone={tz}
            selectedId={selectedId}
            onSelect={(i) => setSelectedId(i.id)}
            onTogglePin={togglePinFilter}
            label="Notes"
          />
          }
          detail={selected && workspaceId ? (
            <div className={`${cardCls} p-4 lg:h-full lg:overflow-y-auto`}>
              <NoteDetail
                key={selected.id}
                note={selected}
                wsId={workspaceId}
                timezone={tz}
                targets={targets}
                projects={(projectsQuery.data?.items ?? []).map((pr) => ({ id: pr.id, name: pr.title || pr.id }))}
                onUpdated={(updated) => updateCached(workspaceId, 'notes', updated)}
                onDeleted={(deleted) => {
                  setSelectedId(null);
                  setUndoItem(deleted);
                  setMessage('Note moved to Trash.');
                  invalidate(workspaceId, 'notes');
                }}
                onOpenItem={(i) => navigate(routeForItemObject(i))}
              />
            </div>
          ) : null}
        />
      )}
    </div>
  );
}

import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useInvalidateItems, useItems } from '../api/hooks';
import type { Item } from '../api/types';
import { LinkManager } from '../components/LinkManager';
import { EmptyState, ErrorState, ListDetail, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar } from '../components/States';
import { badgeCls, btnGhost, btnPrimary, cardCls, inputCls, labelCls, listCls, sectionHeadingCls } from '../components/ui';
import { downloadBlob } from '../lib/csv';
import { errorMessage, formatDateTime } from '../lib/format';
import { useSelectedId } from '../lib/useSelectedId';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItemObject } from '../views/registry';

export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const DOCUMENT_EXTENSIONS = ['.pdf', '.txt', '.md', '.csv', '.png', '.jpg', '.jpeg', '.gif', '.webp'];

export function documentTypeError(file: File): string | null {
  if (file.size > MAX_DOCUMENT_BYTES) return 'That file is too large (25 MiB maximum).';
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  if (!DOCUMENT_EXTENSIONS.includes(ext)) {
    return `That file type is not allowed. Allowed: ${DOCUMENT_EXTENSIONS.join(', ')}.`;
  }
  return null;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export default function Documents() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invalidate = useInvalidateItems();
  const [message, setMessage] = useState<string | null>(null);
  const [undoItem, setUndoItem] = useState<Item | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const [selectedId, setSelectedId] = useSelectedId(params.get('open'));

  const docsQuery = useItems(workspaceId, 'documents', { trash: showTrash, limit: 100 });
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const tasksQuery = useItems(workspaceId, 'tasks', { limit: 100 });
  const notesQuery = useItems(workspaceId, 'notes', { limit: 100 });
  const docs = docsQuery.data?.items ?? [];
  const selected = docs.find((d) => d.id === selectedId) ?? null;
  const projects = (projectsQuery.data?.items ?? []).map((p) => ({ id: p.id, name: p.title || p.id }));
  const targets = [...(projectsQuery.data?.items ?? []), ...(tasksQuery.data?.items ?? []), ...(notesQuery.data?.items ?? [])];


  const uploadMut = useMutation({
    mutationFn: (f: File) => {
      if (!workspaceId) throw new Error('No workspace selected');
      setProgress(0);
      return api.uploadDocument(workspaceId, f, { title: title.trim() || undefined, projectId: projectId || undefined }, (loaded, total) => {
        setProgress(total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null);
      });
    },
    onSuccess: (created) => {
      setUndoItem(null);
      setProgress(null);
      setFile(null);
      setTitle('');
      setMessage(`Uploaded “${created.title}”.`);
      setSelectedId(created.id);
      if (workspaceId) invalidate(workspaceId, 'documents');
    },
    onError: (e) => {
      setProgress(null);
      setError(errorMessage(e));
    },
  });

  const trashMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.deleteItem(workspaceId, 'documents', item.id, item.version);
    },
    onSuccess: (r, item) => {
      setSelectedId(null);
      setUndoItem(r);
      setMessage(`Moved “${item.title}” to trash.`);
      if (workspaceId) invalidate(workspaceId, 'documents');
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const restoreMut = useMutation({
    mutationFn: (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.restoreItem(workspaceId, 'documents', item.id, item.version);
    },
    onSuccess: (_r, item) => {
      setUndoItem(null);
      setMessage(`Restored “${item.title}”.`);
      if (workspaceId) invalidate(workspaceId, 'documents');
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const patchProjectMut = useMutation({
    mutationFn: ({ item, projectId: pid }: { item: Item; projectId: string }) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchItem(workspaceId, 'documents', item.id, { projectId: pid || null, version: item.version });
    },
    onSuccess: (updated) => {
      setMessage(`Linked “${updated.title}” to its project.`);
      if (workspaceId) invalidate(workspaceId, 'documents');
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const downloadMut = useMutation({
    mutationFn: async (item: Item) => {
      if (!workspaceId) throw new Error('No workspace selected');
      const blob = await api.downloadDocumentBlob(workspaceId, item.id);
      const lockedName = typeof item.data.filename === 'string' ? item.data.filename : `${item.title || 'document'}.bin`;
      downloadBlob(blob, lockedName);
      return item;
    },
    onSuccess: (item) => setMessage(`Downloaded “${item.title}”.`),
    onError: (e) => setError(errorMessage(e)),
  });

  const submitUpload = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!file) {
      setError('Choose a file to upload.');
      return;
    }
    const typeError = documentTypeError(file);
    if (typeError) {
      setError(typeError);
      return;
    }
    uploadMut.mutate(file);
  };

  if (!workspaceId && !docsQuery.isLoading) return <NoWorkspaceState />;

  return (
    <div>
      <PageHeader title="Documents" />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoItem(null); }}
        onUndo={undoItem ? () => restoreMut.mutate(undoItem) : undefined}
      />
      <Toolbar ariaLabel="Document filters">
        <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
          <input
            type="checkbox"
            className="h-5 w-5 accent-amber-700"
            checked={showTrash}
            onChange={(e) => setShowTrash(e.target.checked)}
          />
          Show trash
        </label>
      </Toolbar>
      {error ? (
        <p role="alert" className="mb-4 text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : null}

      {!showTrash ? (
        <section aria-label="Upload a document" className={`${cardCls} mb-4 p-4`}>
          <h2 className={`${sectionHeadingCls} mb-3`}>Upload a document</h2>
          <form onSubmit={submitUpload} className="grid items-end gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <div>
              <label htmlFor="doc-file" className={labelCls}>File</label>
              <input
                id="doc-file"
                type="file"
                accept={DOCUMENT_EXTENSIONS.join(',')}
                className={inputCls}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setError(null);
                }}
              />
              {file ? (
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {file.name} · {formatSize(file.size)}
                  {file.size > MAX_DOCUMENT_BYTES ? ' — too large' : ''}
                </p>
              ) : null}
            </div>
            <div>
              <label htmlFor="doc-title" className={labelCls}>Title (optional)</label>
              <input id="doc-title" className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to the file name" />
            </div>
            <div>
              <label htmlFor="doc-project" className={labelCls}>Project (optional)</label>
              <select id="doc-project" className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">No project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <button type="submit" className={btnPrimary} disabled={uploadMut.isPending || !file}>
              {uploadMut.isPending ? 'Uploading…' : 'Upload document'}
            </button>
            {progress !== null ? (
              <div className="lg:col-span-4">
                <div
                  role="progressbar"
                  aria-label="Upload progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  className="h-3 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
                >
                  <div className="h-full bg-amber-600 transition-all" style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Uploading… {progress}%</p>
              </div>
            ) : null}
          </form>
        </section>
      ) : null}

      {docsQuery.isLoading ? (
        <LoadingState label="Loading documents" />
      ) : docsQuery.isError ? (
        <ErrorState message={errorMessage(docsQuery.error)} onRetry={() => void docsQuery.refetch()} />
      ) : docs.length === 0 ? (
        <EmptyState
          title={showTrash ? 'Trash is empty' : 'No documents yet'}
          message={showTrash ? 'Deleted documents land here first so you can restore them.' : 'Upload a PDF, image, text, or CSV file to keep it with your projects.'}
        />
      ) : (
        <ListDetail
          hasSelection={Boolean(selected)}
          onBack={() => setSelectedId(null)}
          backLabel="Back to documents"
          heightClass="lg:h-[calc(100dvh-276px)]"
          list={
          <ul className={`${listCls} h-full divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800`} aria-label="Documents">
            {docs.map((d) => {
              const filename = typeof d.data.filename === 'string' ? d.data.filename : d.title;
              const size = typeof d.data.size === 'number' ? d.data.size : null;
              const sha = typeof d.data.sha256 === 'string' ? d.data.sha256 : '';
              const rowBtn = 'inline-flex min-h-11 items-center justify-center rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50 md:min-h-9 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800';
              return (
                <li key={d.id} className={`flex min-h-11 items-center gap-2 px-3 py-2 md:min-h-9 ${selectedId === d.id ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`} aria-current={selectedId === d.id ? 'true' : undefined}>
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left text-sm font-medium text-zinc-900 dark:text-zinc-50"
                    onClick={() => setSelectedId(d.id)}
                  >
                    {d.title || '(untitled document)'}
                  </button>
                  <span className="hidden max-w-44 truncate text-xs text-zinc-500 min-[640px]:block dark:text-zinc-400">
                    {filename}{size !== null ? ` · ${formatSize(size)}` : ''}
                  </span>
                  {showTrash ? <span className={`${badgeCls} hidden sm:inline-flex`}>in trash</span> : d.status && d.status !== 'ready' ? <span className={`${badgeCls} hidden sm:inline-flex`}>{d.status}</span> : null}
                  {sha ? <span className={`${badgeCls} hidden lg:inline-flex`} title={sha}>sha256 {sha.slice(0, 8)}…</span> : null}
                  <span className="hidden text-xs text-zinc-500 xl:block dark:text-zinc-400">{formatDateTime(d.createdAt, tz)}</span>
                  <span className="flex shrink-0 gap-2">
                    {!showTrash ? (
                      <button
                        type="button"
                        className={rowBtn}
                        disabled={downloadMut.isPending}
                        onClick={() => downloadMut.mutate(d)}
                        aria-label={`Download ${d.title}`}
                      >
                        Download
                      </button>
                    ) : null}
                    {showTrash ? (
                      <button type="button" className={rowBtn} disabled={restoreMut.isPending} onClick={() => restoreMut.mutate(d)} aria-label={`Restore ${d.title}`}>
                        Restore
                      </button>
                    ) : (
                      <button type="button" className={rowBtn} disabled={trashMut.isPending} onClick={() => trashMut.mutate(d)} aria-label={`Move ${d.title} to trash`}>
                        Trash
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          }
          detail={selected ? (
            <section aria-label="Document details" className={`${cardCls} space-y-4 p-4 lg:h-full lg:overflow-y-auto`}>
              <div>
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title || '(untitled document)'}</h2>
                <dl className="mt-2 space-y-1 text-sm text-zinc-600 dark:text-zinc-300">
                  <div><dt className="inline font-medium">File name: </dt><dd className="inline">{String(selected.data.filename ?? '—')}</dd></div>
                  <div><dt className="inline font-medium">Size: </dt><dd className="inline">{typeof selected.data.size === 'number' ? formatSize(selected.data.size) : '—'}</dd></div>
                  <div><dt className="inline font-medium">Type: </dt><dd className="inline">{String(selected.data.contentType ?? '—')}</dd></div>
                  <div><dt className="inline font-medium">Checksum: </dt><dd className="inline break-all">{String(selected.data.sha256 ?? '—')}</dd></div>
                </dl>
              </div>
              <div className="flex flex-wrap gap-2">
                {!showTrash ? (
                  <>
                    <button
                      type="button"
                      className={btnGhost}
                      disabled={downloadMut.isPending}
                      onClick={() => downloadMut.mutate(selected)}
                      aria-label={`Download ${selected.title}`}
                    >
                      Download
                    </button>
                    <button type="button" className={btnGhost} disabled={trashMut.isPending} onClick={() => trashMut.mutate(selected)} aria-label={`Move ${selected.title} to trash`}>
                      Move to trash
                    </button>
                  </>
                ) : (
                  <button type="button" className={btnGhost} disabled={restoreMut.isPending} onClick={() => restoreMut.mutate(selected)} aria-label={`Restore ${selected.title}`}>
                    Restore
                  </button>
                )}
              </div>
              {!showTrash ? (
                <DocumentProjectForm
                  key={`${selected.id}-${selected.version}`}
                  item={selected}
                  projects={projects}
                  isPending={patchProjectMut.isPending}
                  onSave={(pid) => patchProjectMut.mutate({ item: selected, projectId: pid })}
                />
              ) : null}
              {workspaceId ? (
                <LinkManager wsId={workspaceId} itemId={selected.id} targets={targets} heading="Links" onOpenItem={(i) => navigate(routeForItemObject(i))} />
              ) : null}
            </section>
          ) : null}
        />
      )}
    </div>
  );
}

function DocumentProjectForm({
  item,
  projects,
  isPending,
  onSave,
}: {
  item: Item;
  projects: { id: string; name: string }[];
  isPending?: boolean;
  onSave: (projectId: string) => void;
}) {
  const [projectId, setProjectId] = useState(item.projectId ?? '');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(projectId);
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <div className="min-w-44 flex-1">
        <label htmlFor="doc-detail-project" className={labelCls}>Project</label>
        <select id="doc-detail-project" className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">No project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>
      <button type="submit" className={btnGhost} disabled={isPending}>
        {isPending ? 'Saving…' : 'Save project'}
      </button>
    </form>
  );
}

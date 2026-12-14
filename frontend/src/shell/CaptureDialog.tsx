import { useMutation } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInvalidateItems } from '../api/hooks';
import type { Item } from '../api/types';
import { Dialog } from '../components/Dialog';
import { btnGhost, btnPrimary, inputCls, labelCls } from '../components/ui';
import { errorMessage, todayInTz } from '../lib/format';
import { submitItemMutation } from '../offline/client';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { capturableTypes, routeForItem, viewForType } from '../views/registry';

export function CaptureDialog({
  open,
  initialType = 'inbox',
  onClose,
}: {
  open: boolean;
  initialType?: string;
  onClose: () => void;
}) {
  const { workspaceId, workspace } = useWorkspace();
  const invalidate = useInvalidateItems();
  const navigate = useNavigate();
  const uid = useId().replace(/:/g, '');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [type, setType] = useState(initialType);
  const [created, setCreated] = useState<Item | null>(null);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undone, setUndone] = useState(false);

  // Parents remount this dialog (key change) per opening, so state starts fresh.
  const createMut = useMutation({
    // Awaited only after the IndexedDB commit when offline queueing is on, so
    // the "captured" acknowledgement below never precedes durable storage.
    mutationFn: () => {
      if (!workspaceId) throw new Error('Create a workspace in Settings first.');
      const view = viewForType(type) ?? viewForType('inbox')!;
      const trimmedUrl = url.trim();
      if (view.type === 'bookmark' && trimmedUrl && !/^https?:\/\//i.test(trimmedUrl)) {
        throw new Error('Enter an http:// or https:// URL for a bookmark.');
      }
      return submitItemMutation({
        workspaceId,
        collection: view.collection,
        type: view.type,
        op: 'create',
        patch: {
          title: title.trim(),
          body: body.trim(),
          status: view.defaultStatus,
          startDate: view.type === 'journal' ? todayInTz(workspace?.timezone ?? 'Asia/Manila') : undefined,
          data: view.type === 'bookmark' ? { url: trimmedUrl || body.trim() } : {},
        },
      });
    },
    onSuccess: (result) => {
      setCreated(result.item);
      setQueued(result.queued);
      if (workspaceId) invalidate(workspaceId);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const undoMut = useMutation({
    mutationFn: () => {
      if (!workspaceId || !created) throw new Error('Nothing to undo');
      const view = viewForType(created.type) ?? viewForType('inbox')!;
      return submitItemMutation({
        workspaceId, collection: view.collection, type: created.type, op: 'delete',
        id: created.id, baseVersion: created.version, baseItem: created, patch: {},
      });
    },
    onSuccess: () => {
      setUndone(true);
      setCreated(null);
      setQueued(false);
      if (workspaceId) invalidate(workspaceId);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    createMut.mutate();
  };

  const capturedLabel = created
    ? queued
      ? 'Saved on this device — pending sync:'
      : created.type === 'inbox'
        ? 'Captured to your inbox.'
        : `Created ${created.type}.`
    : '';

  return (
    <Dialog open={open} title="Quick capture" onClose={onClose}>
      {created ? (
        <div className="space-y-4">
          <p role="status" className="text-sm text-zinc-700 dark:text-zinc-200">
            {capturedLabel} <span className="font-medium">“{created.title}”</span>
          </p>
          {error ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btnPrimary}
              onClick={() => {
                onClose();
                navigate(routeForItem(created.type, created.id));
              }}
            >
              Open item
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => {
                setCreated(null);
                setQueued(false);
                setTitle('');
                setBody('');
                setUrl('');
              }}
            >
              Capture another
            </button>
            <button type="button" className={btnGhost} onClick={() => undoMut.mutate()} disabled={undoMut.isPending}>
              {undoMut.isPending ? 'Undoing…' : 'Undo'}
            </button>
            <button type="button" className={btnGhost} onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      ) : undone ? (
        <div className="space-y-4">
          <p role="status" className="text-sm text-zinc-700 dark:text-zinc-200">Capture undone — item moved to Trash.</p>
          <button type="button" className={btnPrimary} onClick={onClose}>
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          {!workspaceId ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              Create a workspace in Settings before capturing.
            </p>
          ) : null}
          <div>
            <label htmlFor={`${uid}-title`} className={labelCls}>What’s on your mind?</label>
            <input
              id={`${uid}-title`}
              data-autofocus
              className={inputCls}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              placeholder="Capture a task, idea, link, or note…"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-body`} className={labelCls}>Details (optional)</label>
            <textarea id={`${uid}-body`} className={inputCls} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          {type === 'bookmark' ? (
            <div>
              <label htmlFor={`${uid}-url`} className={labelCls}>URL</label>
              <input
                id={`${uid}-url`}
                className={inputCls}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/article"
                inputMode="url"
              />
            </div>
          ) : null}
          <div>
            <label htmlFor={`${uid}-type`} className={labelCls}>Save as</label>
            <select id={`${uid}-type`} className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
              {capturableTypes.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.type === 'inbox' ? 'Inbox (classify later)' : t.singular}
                </option>
              ))}
            </select>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button type="submit" className={btnPrimary} disabled={createMut.isPending}>
              {createMut.isPending ? 'Capturing…' : 'Capture'}
            </button>
            <button type="button" className={btnGhost} onClick={onClose}>
              Cancel
            </button>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Shortcut: C anywhere</span>
          </div>
        </form>
      )}
    </Dialog>
  );
}

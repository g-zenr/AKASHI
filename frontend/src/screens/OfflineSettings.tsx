import { Download, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '../components/Dialog';
import { PageHeader } from '../components/States';
import { btnGhost, btnPrimary, cardCls } from '../components/ui';
import { formatDateTime } from '../lib/format';
import { useOffline } from '../offline/OfflineContext';
import { useWorkspace } from '../workspace/WorkspaceContext';

export default function OfflineSettings() {
  const offline = useOffline();
  const { workspaces, workspace, workspaceId } = useWorkspace();
  const [message, setMessage] = useState<string | null>(null);
  const [disableWs, setDisableWs] = useState<string | null>(null);
  const [confirmNoCache, setConfirmNoCache] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [shellCached, setShellCached] = useState<boolean | null>(() =>
    typeof navigator === 'undefined' || !('serviceWorker' in navigator) ? false : null,
  );

  useEffect(() => {
    let cancelled = false;
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        if (!cancelled) setShellCached(regs.length > 0);
      })
      .catch(() => {
        if (!cancelled) setShellCached(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const statusText = !offline.online
    ? 'Offline — changes are saved on this device and sync later.'
    : offline.conflicts > 0
      ? `Conflicted — ${offline.conflicts} item${offline.conflicts === 1 ? '' : 's'} need review below.`
      : offline.pending > 0 || offline.failed > 0
        ? `Pending sync — ${offline.pending} queued${offline.failed ? `, ${offline.failed} failed` : ''}.`
        : 'Synced';

  const onToggleWorkspace = (wsId: string, enabled: boolean) => {
    setMessage(null);
    if (!enabled) {
      setDisableWs(wsId);
      return;
    }
    void offline
      .setOptIn(wsId, true)
      .then(() => setMessage('Offline enabled for this workspace. Its tasks and notes are cached on this device and sync when you reconnect.'))
      .catch((e: unknown) => setMessage(e instanceof Error ? e.message : 'Could not enable offline mode.'));
  };

  const onToggleNoCache = (enabled: boolean) => {
    setMessage(null);
    if (enabled) {
      setConfirmNoCache(true);
      return;
    }
    void offline.setNoCache(false).then(() => setMessage('No-cache mode off. Per-workspace offline opt-in applies again.'));
  };

  const applyNoCache = async () => {
    setConfirmNoCache(false);
    await offline.setNoCache(true);
    await offline.clearAll();
    setMessage('No-cache mode on. Cached copies and queued changes on this device were cleared; nothing new is stored locally.');
  };

  const applyDisableWs = async () => {
    if (!disableWs) return;
    const ws = disableWs;
    setDisableWs(null);
    await offline.setOptIn(ws, false);
    await offline.clearWorkspace(ws);
    setMessage('Offline disabled for that workspace. Its cached copies and queued changes on this device were cleared.');
  };

  const unsynced = offline.pending + offline.failed + offline.conflicts;
  const disableWsName = workspaces.find((w) => w.id === disableWs)?.name ?? '';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Offline"
        description="Install Akashi, cache tasks and notes for workspaces you choose, and review queued or conflicted changes."
        actions={<Link to="/settings" className={btnGhost}>Back to Settings</Link>}
      />
      {message ? (
        <p role="status" className="rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {message}
        </p>
      ) : null}

      <section aria-label="Sync status" className={`${cardCls} p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="flex items-center gap-2 font-medium text-zinc-900 dark:text-zinc-50">
            {offline.online ? <Wifi className="h-5 w-5" aria-hidden /> : <WifiOff className="h-5 w-5" aria-hidden />}
            {statusText}
          </p>
          <button
            type="button"
            className={btnPrimary}
            disabled={offline.syncing || !workspaceId}
            onClick={() => void offline.syncNow().then((r) => {
              if (r) setMessage(r.revoked ? 'Sync stopped: workspace access was revoked.' : r.aborted ? 'Still offline or signed out — queued changes remain on this device.' : 'Sync finished.');
            })}
          >
            <RefreshCw className="mr-1.5 inline h-4 w-4" aria-hidden />
            {offline.syncing ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
        <dl className="mt-3 grid gap-2 text-sm text-zinc-600 sm:grid-cols-2 dark:text-zinc-300">
          <div><dt className="inline">Pending changes: </dt><dd className="inline"><strong>{offline.pending}</strong></dd></div>
          <div><dt className="inline">Failed changes: </dt><dd className="inline"><strong>{offline.failed}</strong></dd></div>
          <div><dt className="inline">Conflicts to review: </dt><dd className="inline"><strong>{offline.conflicts}</strong></dd></div>
          <div><dt className="inline">Last synced: </dt><dd className="inline"><strong>{offline.lastSyncAt ? formatDateTime(offline.lastSyncAt) : 'not yet on this device'}</strong></dd></div>
          <div><dt className="inline">Active workspace: </dt><dd className="inline"><strong>{workspace?.name ?? 'none'}</strong></dd></div>
          <div><dt className="inline">No-cache mode: </dt><dd className="inline"><strong>{offline.noCacheMode ? 'on' : 'off'}</strong></dd></div>
        </dl>
        <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
          Sync also runs when the app launches, when this tab regains focus, and when the connection returns.
          {shellCached === null ? '' : shellCached ? ' The app shell is cached by the service worker; API responses are never cached.' : ' The service worker is not active in this browser, so the app shell cannot load offline yet.'}
        </p>
      </section>

      <section aria-label="Install app" className={`${cardCls} space-y-3 p-4`}>
        <h2 className="font-semibold">Installable app</h2>
        {offline.canInstall ? (
          <button type="button" className={btnPrimary} onClick={() => void offline.installApp()}>
            <Download className="mr-1.5 inline h-4 w-4" aria-hidden /> Install Akashi
          </button>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            On iPhone/iPad, use Safari’s Share sheet → “Add to Home Screen”. On desktop Chrome/Edge, use the install icon in the address bar.
            No app store release is needed.
          </p>
        )}
      </section>

      <section aria-label="Per-workspace offline opt-in" className={`${cardCls} space-y-3 p-4`}>
        <h2 className="font-semibold">Offline for tasks and notes</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Offline caching is off until you opt in per workspace. When on, tasks and notes for that workspace are
          stored in this browser (IndexedDB), edits queue durably, and sync on reconnect. Other workspaces are untouched.
        </p>
        {workspaces.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No workspaces yet.</p>
        ) : (
          <ul className="space-y-2">
            {workspaces.map((w) => {
              const optedIn = offline.isOptedIn(w.id);
              return (
                <li key={w.id} className="flex items-center justify-between gap-3 rounded-md border border-zinc-200 px-3 py-2 dark:border-zinc-800">
                  <label htmlFor={`offline-ws-${w.id}`} className="text-sm text-zinc-800 dark:text-zinc-100">
                    <span className="font-medium">{w.name}</span>
                    <span className="text-zinc-500 dark:text-zinc-400"> · {w.kind}{w.id === workspaceId ? ' · active' : ''}</span>
                  </label>
                  <input
                    id={`offline-ws-${w.id}`}
                    type="checkbox"
                    className="h-5 w-5 accent-amber-700"
                    checked={optedIn}
                    disabled={offline.noCacheMode}
                    onChange={(e) => onToggleWorkspace(w.id, e.target.checked)}
                    aria-label={`Enable offline caching for ${w.name}`}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {offline.noCacheMode ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            No-cache mode is on, so offline opt-in has no effect.
          </p>
        ) : null}
      </section>

      <section aria-label="No-cache mode" className={`${cardCls} space-y-3 p-4`}>
        <h2 className="font-semibold">No-cache mode (shared devices)</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Off by default. Turn it on for a shared or company device: no workspace content is stored in this browser,
          queued offline changes are cleared, and starting a task or note requires a connection.
        </p>
        <label className="flex items-center gap-2 text-sm text-zinc-800 dark:text-zinc-100">
          <input
            type="checkbox"
            className="h-5 w-5 accent-amber-700"
            checked={offline.noCacheMode}
            onChange={(e) => onToggleNoCache(e.target.checked)}
          />
          Do not cache content on this device
        </label>
      </section>

      <section aria-label="Pending changes" className={`${cardCls} space-y-3 p-4`}>
        <h2 className="font-semibold">Pending changes{workspace?.name ? ` — ${workspace.name}` : ''}</h2>
        {offline.queue.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">Nothing queued. Offline edits will appear here until they sync.</p>
        ) : (
          <ul className="space-y-2">
            {offline.queue.map((q) => (
              <li key={q.seq ?? q.mutationId} className="rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                <span className="font-medium capitalize">{q.mutation.op}</span>{' '}
                {q.mutation.type}
                {q.localItem?.title ? <>: “{q.localItem.title}”</> : null}{' '}
                <span className="text-zinc-500 dark:text-zinc-400">
                  · queued {formatDateTime(q.queuedAt)} · attempts {q.attempts} · {q.status}
                </span>
                {q.lastError ? <p role="alert" className="mt-1 text-red-600 dark:text-red-400">{q.lastError}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Conflicts" className={`${cardCls} space-y-3 p-4`}>
        <h2 className="font-semibold">Conflicts{workspace?.name ? ` — ${workspace.name}` : ''}</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          When the same item changed elsewhere, both versions are kept here. Nothing is overwritten until you choose.
        </p>
        {offline.conflictList.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No conflicts. Edited-elsewhere items will appear here for review.</p>
        ) : (
          <ul className="space-y-3">
            {offline.conflictList.map((c) => (
              <li key={c.key} className="rounded-md border border-amber-500/60 bg-amber-50 px-3 py-3 text-sm dark:bg-amber-950/40">
                <p className="font-medium text-amber-900 dark:text-amber-100">
                  {c.serverItem.title || c.localItem?.title || c.type} ({c.type})
                </p>
                <p className="mt-1 text-amber-800 dark:text-amber-200">
                  Your version (based on v{c.baseItem?.version ?? '?'}) vs server v{c.serverItem.version}.
                </p>
                {c.localItem?.body || c.serverItem.body ? (
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <div>
                      <p className="font-medium">Your version</p>
                      <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-200">{c.localItem?.title}{c.localItem?.body ? `\n${c.localItem.body}` : ''}</p>
                    </div>
                    <div>
                      <p className="font-medium">Server version</p>
                      <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-200">{c.serverItem.title}{c.serverItem.body ? `\n${c.serverItem.body}` : ''}</p>
                    </div>
                  </div>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btnGhost} disabled={offline.syncing} onClick={() => workspaceId && void offline.resolve(workspaceId, c.key, 'mine')}>
                    Keep mine
                  </button>
                  <button type="button" className={btnGhost} disabled={offline.syncing} onClick={() => workspaceId && void offline.resolve(workspaceId, c.key, 'server')}>
                    Use server version
                  </button>
                  <button type="button" className={btnPrimary} disabled={offline.syncing} onClick={() => workspaceId && void offline.resolve(workspaceId, c.key, 'merge')}>
                    Merge versions
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Clear local offline data" className={`${cardCls} space-y-3 p-4`}>
        <h2 className="font-semibold">Clear local offline data</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Removes cached tasks/notes, queued changes, conflicts and sync cursors from this browser.
          {unsynced > 0 ? ` Warning: ${unsynced} unsynced or conflicted change${unsynced === 1 ? '' : 's'} will be lost.` : ''}
        </p>
        <button type="button" className={btnGhost} onClick={() => setConfirmClear(true)}>
          Clear cached offline data
        </button>
      </section>

      <ConfirmDialog
        open={Boolean(disableWs)}
        title="Disable offline for this workspace?"
        message={`Cached tasks and notes for “${disableWsName}” on this device will be removed, including any queued changes that have not synced yet.`}
        confirmLabel="Disable and clear"
        onCancel={() => setDisableWs(null)}
        onConfirm={() => void applyDisableWs()}
      />
      <ConfirmDialog
        open={confirmNoCache}
        title="Turn on no-cache mode?"
        message={unsynced > 0
          ? `No-cache mode stores nothing locally. ${unsynced} unsynced or conflicted change${unsynced === 1 ? ' will' : 's will'} be lost. Turn it on anyway?`
          : 'No-cache mode stores nothing locally. Cached copies and queued changes on this device will be cleared.'}
        confirmLabel="Turn on no-cache"
        onCancel={() => setConfirmNoCache(false)}
        onConfirm={() => void applyNoCache()}
      />
      <ConfirmDialog
        open={confirmClear}
        title="Clear cached offline data?"
        message={unsynced > 0
          ? `${unsynced} unsynced or conflicted change${unsynced === 1 ? ' will' : 's will'} be lost forever. Cached copies on this device will also be removed. Server data already synced is not changed.`
          : 'Cached copies, queued changes, conflicts and sync cursors on this device will be removed. Server data is not changed.'}
        confirmLabel="Clear local data"
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          setConfirmClear(false);
          void offline.clearAll().then(() => setMessage('Local offline data cleared.'));
        }}
      />
    </div>
  );
}

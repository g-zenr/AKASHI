import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, clearLocalCaches } from '../auth/AuthContext';
import { api } from '../api/client';
import { qk } from '../api/hooks';
import { ConfirmDialog } from '../components/Dialog';
import { LoadingState, PageHeader } from '../components/States';
import { btnGhost, btnPrimary, cardCls, inputCls, labelCls } from '../components/ui';
import { downloadBlob } from '../lib/csv';
import { errorMessage } from '../lib/format';
import { useOffline } from '../offline/OfflineContext';
import { useTheme, type ThemePref } from '../theme/ThemeContext';
import { useWorkspace } from '../workspace/WorkspaceContext';

const TIMEZONES = [
  'Asia/Manila',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Asia/Kolkata',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'UTC',
];

export default function Settings() {
  const { user, signOutUser } = useAuth();
  const offline = useOffline();
  const unsyncedCount = offline.pending + offline.failed + offline.conflicts;
  const { pref, setPref } = useTheme();
  const { workspaces, workspace, workspaceId, setWorkspaceId } = useWorkspace();
  const qc = useQueryClient();

  const meQuery = useQuery({ queryKey: qk.me, queryFn: () => api.getMe(), retry: false });
  const [message, setMessage] = useState<string | null>(null);
  const [locale, setLocale] = useState<string | null>(null);
  const [tzDraft, setTzDraft] = useState<string | null>(null);
  const [confirmCache, setConfirmCache] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [confirmImport, setConfirmImport] = useState(false);
  const [importResult, setImportResult] = useState<string | null>(null);

  // workspace creation form
  const [wsName, setWsName] = useState('');
  const [wsKind, setWsKind] = useState('personal');
  const [wsTz, setWsTz] = useState('Asia/Manila');
  const [wsCurrency, setWsCurrency] = useState('PHP');

  const invalidateMeWs = () => {
    void qc.invalidateQueries({ queryKey: qk.me });
    void qc.invalidateQueries({ queryKey: qk.workspaces });
  };

  const themeMut = useMutation({
    mutationFn: (t: ThemePref) => api.patchMe({ theme: t }),
    onSuccess: (_d, t) => {
      setMessage(`Theme saved: ${t}.`);
      invalidateMeWs();
    },
    onError: (e) => setMessage(`Theme applied on this device, but saving to your account failed: ${errorMessage(e)}`),
  });

  const localeMut = useMutation({
    mutationFn: (value: string) => api.patchMe({ locale: value }),
    onSuccess: () => {
      setMessage('Locale saved.');
      invalidateMeWs();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const defaultWsMut = useMutation({
    mutationFn: (id: string) => api.patchMe({ defaultWorkspaceId: id }),
    onSuccess: (_d, id) => {
      setWorkspaceId(id);
      setMessage('Default workspace saved.');
      invalidateMeWs();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const tzMut = useMutation({
    mutationFn: (tz: string) => {
      if (!workspaceId) throw new Error('No workspace selected');
      return api.patchWorkspace(workspaceId, { timezone: tz });
    },
    onSuccess: () => {
      setMessage('Workspace timezone saved.');
      invalidateMeWs();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const createWsMut = useMutation({
    mutationFn: () =>
      api.createWorkspace({
        name: wsName.trim(),
        kind: wsKind,
        timezone: wsTz,
        currency: wsCurrency.trim().toUpperCase().slice(0, 3) || 'PHP',
      }),
    onSuccess: (created) => {
      setWsName('');
      setMessage(`Workspace “${created.name}” created.`);
      invalidateMeWs();
      setWorkspaceId(created.id);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const exportMut = useMutation({
    mutationFn: async () => {
      if (!workspaceId) throw new Error('Select a workspace first.');
      const blob = await api.exportWorkspace(workspaceId);
      downloadBlob(blob, 'akashi-export.zip');
    },
    onSuccess: () => setMessage('Workspace exported. Check your downloads for akashi-export.zip.'),
    onError: (e) => setMessage(errorMessage(e)),
  });

  const importMut = useMutation({
    mutationFn: async () => {
      if (!workspaceId) throw new Error('Select a workspace first.');
      if (!importFile) throw new Error('Choose an export file first.');
      return api.importWorkspace(workspaceId, importFile);
    },
    onSuccess: (result) => {
      setImportFile(null);
      const detail =
        result.errors.length > 0 ? ` Errors: ${result.errors.join('; ')}` : '';
      setImportResult(
        result.imported > 0
          ? `Imported ${result.imported} item${result.imported === 1 ? '' : 's'} (${result.skipped} skipped).${detail}`
          : `Nothing new imported — ${result.skipped} item${result.skipped === 1 ? '' : 's'} already present and skipped. Importing the same export twice changes nothing.${detail}`,
      );
      setMessage('Import finished.');
      invalidateMeWs();
      void qc.invalidateQueries({ queryKey: ['items', workspaceId ?? ''] });
    },
    onError: (e) => setImportResult(errorMessage(e)),
  });

  const applyTheme = (t: ThemePref) => {
    setPref(t);
    themeMut.mutate(t);
  };

  const saveLocale = (e: FormEvent) => {
    e.preventDefault();
    localeMut.mutate((locale ?? meQuery.data?.locale ?? '').trim());
  };

  const saveTz = (e: FormEvent) => {
    e.preventDefault();
    tzMut.mutate(tzDraft ?? workspace?.timezone ?? 'Asia/Manila');
  };

  const createWs = (e: FormEvent) => {
    e.preventDefault();
    if (wsName.trim()) createWsMut.mutate();
  };

  const effectiveLocale = locale ?? meQuery.data?.locale ?? '';
  const effectiveTz = tzDraft ?? workspace?.timezone ?? 'Asia/Manila';
  const tzOptions = Array.from(new Set([effectiveTz, ...TIMEZONES]));

  if (meQuery.isLoading) {
    return (
      <div>
        <PageHeader title="Settings" />
        <LoadingState label="Loading settings" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Account, workspaces, timezone, theme, and local cache controls." />
      {message ? (
        <p role="status" className="rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {message}
        </p>
      ) : null}
      {meQuery.isError ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          Could not load your profile ({errorMessage(meQuery.error)}). Workspace and theme settings below still apply on this device.
        </p>
      ) : null}

      <section aria-label="Profile" className={`${cardCls} p-4`}>
        <h2 className="mb-2 font-semibold">Profile</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Signed in as <span className="font-medium">{meQuery.data?.email ?? user?.email ?? 'account'}</span>
          {workspace ? <> · Active workspace: <span className="font-medium">{workspace.name}</span></> : null}
        </p>
        <div className="mt-3">
          <button type="button" className={btnGhost} onClick={() => setConfirmLogout(true)}>
            Sign out
          </button>
        </div>
      </section>

      <section aria-label="Appearance" className={`${cardCls} p-4`}>
        <h2 className="mb-3 font-semibold">Theme</h2>
        <fieldset>
          <legend className="sr-only">Theme preference</legend>
          <div className="flex flex-wrap gap-4">
            {(['dark', 'light', 'system'] as ThemePref[]).map((t) => (
              <label key={t} className="flex items-center gap-2 text-sm capitalize">
                <input type="radio" name="theme" className="h-4 w-4 accent-amber-700" checked={pref === t} onChange={() => applyTheme(t)} />
                {t === 'dark' ? 'Dark' : t === 'light' ? 'Light' : 'System'}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">Dark is the default on first visit. Your choice is saved on this device and to your account.</p>
      </section>

      <section aria-label="Locale and timezone" className={`${cardCls} space-y-4 p-4`}>
        <h2 className="font-semibold">Locale &amp; timezone</h2>
        <form onSubmit={saveLocale} className="flex flex-wrap items-end gap-2">
          <div className="min-w-52 flex-1">
            <label htmlFor="settings-locale" className={labelCls}>Locale</label>
            <input id="settings-locale" className={inputCls} value={effectiveLocale} onChange={(e) => setLocale(e.target.value)} placeholder="en-PH" />
          </div>
          <button type="submit" className={btnGhost} disabled={localeMut.isPending}>Save locale</button>
        </form>
        <form onSubmit={saveTz} className="flex flex-wrap items-end gap-2">
          <div className="min-w-52 flex-1">
            <label htmlFor="settings-timezone" className={labelCls}>Workspace timezone</label>
            <select id="settings-timezone" className={inputCls} value={effectiveTz} onChange={(e) => setTzDraft(e.target.value)}>
              {tzOptions.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <button type="submit" className={btnGhost} disabled={tzMut.isPending || !workspaceId}>Save timezone</button>
        </form>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">Today, due dates, and timestamps use the active workspace timezone (default Asia/Manila).</p>
      </section>

      <section aria-label="Workspaces" className={`${cardCls} space-y-4 p-4`}>
        <h2 className="font-semibold">Workspaces</h2>
        {workspaces.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No workspaces yet. Create one below.</p>
        ) : (
          <ul className="space-y-2">
            {workspaces.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-800">
                <span>
                  <span className="font-medium text-zinc-900 dark:text-zinc-50">{w.name}</span>{' '}
                  <span className="text-zinc-500 dark:text-zinc-400">({w.kind} · {w.timezone} · {w.currency}){w.archivedAt ? ' · archived' : ''}</span>
                  {w.id === workspaceId ? <span className="ml-2 text-amber-700 dark:text-amber-400">active</span> : null}
                  {w.id === meQuery.data?.defaultWorkspaceId ? <span className="ml-2 text-zinc-500 dark:text-zinc-400">default</span> : null}
                </span>
                <span className="flex gap-1.5">
                  {w.id !== workspaceId ? (
                    <button type="button" className={btnGhost} onClick={() => setWorkspaceId(w.id)}>Switch</button>
                  ) : null}
                  {w.id !== meQuery.data?.defaultWorkspaceId ? (
                    <button type="button" className={btnGhost} onClick={() => defaultWsMut.mutate(w.id)}>Make default</button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={createWs} className="grid gap-2 border-t border-zinc-200 pt-4 sm:grid-cols-2 dark:border-zinc-800">
          <div>
            <label htmlFor="ws-name" className={labelCls}>New workspace name</label>
            <input id="ws-name" className={inputCls} required value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder="Personal" />
          </div>
          <div>
            <label htmlFor="ws-kind" className={labelCls}>Kind</label>
            <select id="ws-kind" className={inputCls} value={wsKind} onChange={(e) => setWsKind(e.target.value)}>
              <option value="personal">Personal</option>
              <option value="work">Work</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label htmlFor="ws-timezone" className={labelCls}>Timezone</label>
            <select id="ws-timezone" className={inputCls} value={wsTz} onChange={(e) => setWsTz(e.target.value)}>
              {TIMEZONES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ws-currency" className={labelCls}>Currency</label>
            <input id="ws-currency" className={inputCls} maxLength={3} value={wsCurrency} onChange={(e) => setWsCurrency(e.target.value)} />
          </div>
          <div>
            <button type="submit" className={btnPrimary} disabled={createWsMut.isPending || !wsName.trim()}>
              {createWsMut.isPending ? 'Creating…' : 'Create workspace'}
            </button>
          </div>
        </form>
      </section>

      <section aria-label="Keyboard shortcuts" className={`${cardCls} p-4`}>
        <h2 className="mb-2 font-semibold">Keyboard shortcuts</h2>
        <ul className="space-y-1 text-sm text-zinc-600 dark:text-zinc-300">
          <li><kbd className="rounded border border-zinc-300 px-1 dark:border-zinc-700">Ctrl</kbd>+<kbd className="rounded border border-zinc-300 px-1 dark:border-zinc-700">K</kbd> — command palette (also Cmd+K on macOS)</li>
          <li><kbd className="rounded border border-zinc-300 px-1 dark:border-zinc-700">C</kbd> — quick capture (when not typing)</li>
          <li><kbd className="rounded border border-zinc-300 px-1 dark:border-zinc-700">Alt</kbd>+<kbd className="rounded border border-zinc-300 px-1 dark:border-zinc-700">←</kbd>/<kbd className="rounded border border-zinc-300 px-1 dark:border-zinc-700">→</kbd> — move a focused task card on the board</li>
          <li><kbd className="rounded border border-zinc-300 px-1 dark:border-zinc-700">Esc</kbd> — close dialogs</li>
        </ul>
      </section>

      <section aria-label="Export and import" className={`${cardCls} space-y-4 p-4`}>
        <h2 className="font-semibold">Export &amp; import</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Export downloads a ZIP archive (manifest, items, links, notes, and files) for the active workspace.
          Importing the same export twice changes nothing — already-present items are skipped.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <button type="button" className={btnGhost} disabled={exportMut.isPending || !workspaceId} onClick={() => exportMut.mutate()}>
            {exportMut.isPending ? 'Exporting…' : 'Export workspace'}
          </button>
          {!workspaceId ? <span className="text-xs text-zinc-500 dark:text-zinc-400">Select a workspace first.</span> : null}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (importFile) setConfirmImport(true);
          }}
          className="flex flex-wrap items-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800"
        >
          <div className="min-w-52 flex-1">
            <label htmlFor="import-file" className={labelCls}>Import file (.zip)</label>
            <input
              id="import-file"
              type="file"
              accept=".zip,application/zip"
              className={inputCls}
              onChange={(e) => {
                setImportFile(e.target.files?.[0] ?? null);
                setImportResult(null);
              }}
            />
          </div>
          <button type="submit" className={btnGhost} disabled={importMut.isPending || !importFile || !workspaceId}>
            {importMut.isPending ? 'Importing…' : 'Import workspace'}
          </button>
        </form>
        {importResult ? (
          <p role="status" className="text-sm text-zinc-600 dark:text-zinc-300">{importResult}</p>
        ) : null}
      </section>

      <section aria-label="Offline" className={`${cardCls} space-y-2 p-4`}>
        <h2 className="font-semibold">Offline &amp; install</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Per-workspace offline opt-in for tasks and notes, no-cache mode for shared devices, pending changes and conflict review.
          {unsyncedCount > 0 ? ` ${unsyncedCount} unsynced or conflicted change${unsyncedCount === 1 ? '' : 's'} on this device.` : ''}
        </p>
        <Link to="/settings/offline" className={btnGhost}>Open offline settings</Link>
      </section>

      <section aria-label="Local data" className={`${cardCls} p-4`}>
        <h2 className="mb-2 font-semibold">Local data &amp; sign-out</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Signing out clears cached server data, offline caches and any preserved note drafts in this browser. Clearing the cache keeps you signed in but drops cached pages, offline data and drafts.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={() => setConfirmCache(true)}>Clear cached data</button>
          <button type="button" className={btnGhost} onClick={() => setConfirmLogout(true)}>Sign out</button>
        </div>
      </section>

      <ConfirmDialog
        open={confirmCache}
        title="Clear cached data?"
        message={unsyncedCount > 0
          ? `Cached pages, offline data and preserved note drafts in this browser will be removed, including ${unsyncedCount} unsynced or conflicted change${unsyncedCount === 1 ? '' : 's'} that will be lost. Server data already synced is not changed.`
          : 'Cached pages, offline data and preserved note drafts in this browser will be removed. Server data is not changed.'}
        confirmLabel="Clear cache"
        onCancel={() => setConfirmCache(false)}
        onConfirm={() => {
          clearLocalCaches(qc);
          setConfirmCache(false);
          setMessage('Local cache cleared.');
          void offline.clearAll();
          void qc.invalidateQueries();
        }}
      />
      <ConfirmDialog
        open={confirmImport}
        title="Import this export?"
        message={`“${importFile?.name ?? ''}” will be imported into the active workspace. Items already present are skipped, so importing twice is safe.`}
        confirmLabel="Import"
        busy={importMut.isPending}
        onCancel={() => setConfirmImport(false)}
        onConfirm={() => {
          setConfirmImport(false);
          importMut.mutate();
        }}
      />
      <ConfirmDialog
        open={confirmLogout}
        title="Sign out?"
        message={unsyncedCount > 0
          ? `Warning: ${unsyncedCount} unsynced or conflicted change${unsyncedCount === 1 ? '' : 's'} on this device will be lost. You will be signed out and local caches and preserved drafts in this browser will be cleared.`
          : 'You will be signed out and local caches and preserved drafts in this browser will be cleared.'}
        confirmLabel="Sign out"
        onCancel={() => setConfirmLogout(false)}
        onConfirm={() => {
          setConfirmLogout(false);
          void signOutUser();
        }}
      />
    </div>
  );
}

import {
  Activity,
  BookOpen,
  Bookmark,
  Calendar as CalendarIcon,
  ChartColumn,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileArchive,
  FileText,
  FolderKanban,
  GraduationCap,
  Home,
  Inbox as InboxIcon,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  Network,
  Plus,
  RefreshCw,
  Repeat,
  Scale,
  Search,
  Sun,
  Settings as SettingsIcon,
  Target,
  Trash2,
  Wallet,
  Wifi,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useDashboard } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { BrandLockup, LogoMark } from '../components/Brand';
import { ConfirmDialog, Dialog } from '../components/Dialog';
import { btnGhost, inputCls } from '../components/ui';
import { useOffline } from '../offline/OfflineContext';
import { api } from '../api/client';
import { useLocale } from '../locale/LocaleContext';
import { useTheme, type ThemePref } from '../theme/ThemeContext';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { CaptureDialog } from './CaptureDialog';
import { CommandPalette } from './CommandPalette';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

const NAV_GROUPS: { heading: string; items: NavItem[] }[] = [
  {
    heading: 'Daily',
    items: [
      { to: '/today', label: 'Today', icon: Home },
      { to: '/inbox', label: 'Inbox', icon: InboxIcon },
      { to: '/tasks', label: 'Tasks', icon: CheckSquare },
      { to: '/calendar', label: 'Calendar', icon: CalendarIcon },
      { to: '/journal', label: 'Journal', icon: BookOpen },
    ],
  },
  {
    heading: 'Knowledge',
    items: [
      { to: '/notes', label: 'Notes', icon: FileText },
      { to: '/projects', label: 'Projects', icon: FolderKanban },
      { to: '/library/bookmarks', label: 'Bookmarks', icon: Bookmark },
      { to: '/library/documents', label: 'Documents', icon: FileArchive },
      { to: '/graph', label: 'Graph', icon: Network },
      { to: '/decisions', label: 'Decisions', icon: Scale },
      { to: '/search', label: 'Search', icon: Search },
    ],
  },
  {
    heading: 'Life',
    items: [
      { to: '/habits', label: 'Habits', icon: Repeat },
      { to: '/goals', label: 'Goals', icon: Target },
      { to: '/learning', label: 'Learning', icon: GraduationCap },
      { to: '/expenses', label: 'Expenses', icon: Wallet },
    ],
  },
  {
    heading: 'System',
    items: [
      { to: '/analytics', label: 'Analytics', icon: ChartColumn },
      { to: '/activity', label: 'Activity', icon: Activity },
      { to: '/trash', label: 'Trash', icon: Trash2 },
      { to: '/settings', label: 'Settings', icon: SettingsIcon },
    ],
  },
];

const SIDEBAR_NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

export function AppShell({ children }: { children?: ReactNode }) {
  // Subscribing here re-renders the shell (and formatted dates/numbers that
  // read the shared locale) when the account locale changes in Settings.
  useLocale();
  const { workspaces, workspaceId, setWorkspaceId, error: wsError } = useWorkspace();
  const { user, signOutUser } = useAuth();
  const { pref: themePref, setPref: setThemePref } = useTheme();
  const offline = useOffline();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const unsyncedCount = offline.pending + offline.failed + offline.conflicts;
  const showSyncStatus =
    !offline.online ||
    offline.pending > 0 ||
    offline.failed > 0 ||
    offline.conflicts > 0 ||
    offline.syncing ||
    Boolean(workspaceId && offline.isOptedIn(workspaceId));
  const requestSignOut = useCallback(() => {
    if (unsyncedCount > 0) {
      setConfirmSignOut(true);
      return;
    }
    void signOutUser();
  }, [signOutUser, unsyncedCount]);
  const dash = useDashboard(workspaceId);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('akashi-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureType, setCaptureType] = useState('inbox');
  const [captureKey, setCaptureKey] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteKey, setPaletteKey] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('akashi-sidebar-collapsed', collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [collapsed]);

  const openCapture = useCallback((type = 'inbox') => {
    setCaptureType(type);
    setCaptureKey((k) => k + 1);
    setPaletteOpen(false);
    setMoreOpen(false);
    setCaptureOpen(true);
  }, []);

  const openPalette = useCallback(() => {
    setPaletteKey((k) => k + 1);
    setCaptureOpen(false);
    setPaletteOpen(true);
  }, []);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (paletteOpen) {
          setPaletteOpen(false);
        } else {
          openPalette();
        }
        return;
      }
      if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target)) {
        if (paletteOpen || captureOpen || moreOpen) return;
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON' || tag === 'A') return;
        e.preventDefault();
        openCapture('inbox');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openCapture, openPalette, paletteOpen, captureOpen, moreOpen]);

  const inboxCount = dash.data?.inboxCount ?? 0;

  const applyTheme = useCallback(
    (t: ThemePref) => {
      setThemePref(t);
      void api.patchMe({ theme: t }).catch(() => undefined);
    },
    [setThemePref],
  );
  const cycleTheme = useCallback(() => {
    applyTheme(themePref === 'dark' ? 'light' : themePref === 'light' ? 'system' : 'dark');
  }, [applyTheme, themePref]);
  const ThemeIcon = themePref === 'dark' ? Moon : themePref === 'light' ? Sun : Monitor;

  const navLinkCls = ({ isActive }: { isActive: boolean }) =>
    `flex h-8 items-center gap-2 rounded-md px-2 text-sm font-medium ${
      isActive
        ? 'bg-amber-700 text-white hover:bg-amber-800'
        : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50'
    } ${collapsed ? 'justify-center px-2' : ''}`;

  const switcher = (
    <div>
      <label htmlFor="workspace-switcher" className="sr-only">Active workspace</label>
      {workspaces.length > 0 ? (
        <select
          id="workspace-switcher"
          className={`${inputCls} ${collapsed ? 'px-1 text-xs' : ''}`}
          value={workspaceId ?? ''}
          onChange={(e) => setWorkspaceId(e.target.value)}
          aria-label="Active workspace"
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>{collapsed ? w.name.slice(0, 1) : w.name}</option>
          ))}
        </select>
      ) : (
        <Link to="/settings" className="block rounded-md border border-dashed border-zinc-300 px-2 py-2 text-center text-sm text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">
          {collapsed ? '+' : 'Create workspace'}
        </Link>
      )}
    </div>
  );

  const bottomItems: { to?: string; label: string; icon: LucideIcon; onClick?: () => void }[] = [
    { to: '/today', label: 'Today', icon: Home },
    { to: '/inbox', label: 'Inbox', icon: InboxIcon },
    { to: '/tasks', label: 'Tasks', icon: CheckSquare },
    { to: '/search', label: 'Search', icon: Search },
    { label: 'More', icon: MoreHorizontal, onClick: () => setMoreOpen(true) },
  ];

  return (
    <div className="min-h-dvh md:flex">
      {/* Desktop sidebar */}
      <aside
        aria-label="Primary"
        className={`sticky top-0 hidden h-dvh shrink-0 flex-col gap-1 border-r border-zinc-200 bg-white p-2 md:flex dark:border-zinc-800 dark:bg-zinc-950 ${collapsed ? 'w-16' : 'w-60'}`}
      >
        <div className={`flex h-8 items-center ${collapsed ? 'justify-center' : 'justify-between'} px-1`}>
          {collapsed ? (
            <Link to="/today" aria-label="Akashi home" title="AKASHI"><LogoMark className="h-7 w-7" /></Link>
          ) : (
            <Link to="/today" aria-label="Akashi home"><BrandLockup compact /></Link>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" aria-hidden /> : <ChevronLeft className="h-4 w-4" aria-hidden />}
          </button>
        </div>
        {switcher}
        <nav aria-label="Main navigation" className="sidebar-nav min-h-0 flex-1 overflow-y-scroll">
          {NAV_GROUPS.map((group, gi) => (
            <div key={group.heading} className={gi === 0 ? '' : 'mt-2'}>
              {collapsed ? (
                <p className="sr-only" aria-hidden="true">{group.heading}</p>
              ) : (
                <p className="px-2 pt-1 pb-1 text-[11px] leading-4 font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
                  {group.heading}
                </p>
              )}
              <ul>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const showBadge = item.to === '/inbox' && inboxCount > 0;
                  return (
                    <li key={item.to}>
                      <NavLink to={item.to} className={navLinkCls} title={collapsed ? item.label : undefined} aria-label={collapsed ? item.label : undefined}>
                        <Icon className="h-4 w-4 shrink-0" aria-hidden />
                        <span className={collapsed ? 'sr-only' : 'flex-1 truncate'}>{item.label}</span>
                        {showBadge ? (
                          <span className="rounded-full bg-zinc-900 px-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-900" aria-label={`${inboxCount} waiting`}>
                            {inboxCount}
                          </span>
                        ) : null}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="shrink-0 space-y-1 pt-1">
          {!collapsed ? (
            <fieldset>
              <legend className="sr-only">Theme</legend>
              <div className="flex rounded-md border border-zinc-300 dark:border-zinc-700" role="group" aria-label="Theme">
                {(['dark', 'light', 'system'] as ThemePref[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={themePref === t}
                    aria-label={`Theme: ${t}`}
                    className={`flex flex-1 items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium capitalize ${themePref === t ? 'bg-amber-700 text-white' : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'}`}
                    onClick={() => applyTheme(t)}
                  >
                    {t === 'dark' ? <Moon className="h-3.5 w-3.5" aria-hidden /> : t === 'light' ? <Sun className="h-3.5 w-3.5" aria-hidden /> : <Monitor className="h-3.5 w-3.5" aria-hidden />}
                    {t === 'dark' ? 'Dark' : t === 'light' ? 'Light' : 'System'}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : (
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Theme: ${themePref}. Change theme`}
              title={`Theme: ${themePref}`}
              className="flex h-9 w-full items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <ThemeIcon className="h-4 w-4" aria-hidden />
            </button>
          )}
          <button type="button" onClick={() => openCapture('inbox')} className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-amber-700 px-3 text-sm font-medium text-white hover:bg-amber-800" aria-label="Quick capture">
            <Plus className="h-5 w-5" aria-hidden />
            <span className={collapsed ? 'sr-only' : ''}>Capture</span>
          </button>
          <div className="flex items-center gap-1">
            <button type="button" onClick={openPalette} className={`${btnGhost} min-h-9 flex-1 ${collapsed ? 'px-2' : ''}`} title={user?.email ?? undefined}>
              <Search className="h-4 w-4" aria-hidden />
              <span className={collapsed ? 'sr-only' : 'truncate'}>Commands</span>
            </button>
            <button type="button" onClick={requestSignOut} aria-label="Sign out" title={user?.email ? `Sign out (${user.email})` : 'Sign out'} className="rounded-md p-2 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800">
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-40 flex items-center justify-between gap-2 border-b border-zinc-200 bg-white/95 px-3 py-2 backdrop-blur md:hidden dark:border-zinc-800 dark:bg-zinc-950/95">
        <Link to="/today" aria-label="Akashi home"><BrandLockup compact /></Link>
        <div className="flex min-w-0 items-center gap-2">
          <select
            className="min-w-0 max-w-28 rounded-md border border-zinc-300 bg-white px-2 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
            value={workspaceId ?? ''}
            onChange={(e) => setWorkspaceId(e.target.value)}
            aria-label="Active workspace"
          >
            {workspaces.length === 0 ? <option value="">No workspace</option> : null}
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
          <button type="button" onClick={cycleTheme} aria-label={`Theme: ${themePref}. Change theme`} title={`Theme: ${themePref}`} className="rounded-md p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
            <ThemeIcon className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" onClick={openPalette} aria-label="Open command palette" className="rounded-md p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
            <Search className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </header>

      <div className="min-w-0 flex-1">
        <main className="w-full min-w-0 flex-1 px-4 py-4 pb-32 md:pb-4 xl:px-6">
          {offline.revokedNotice ? (
            <p role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              <span>{offline.revokedNotice}</span>
              <button type="button" className="underline" onClick={offline.dismissRevokedNotice}>Dismiss</button>
            </p>
          ) : null}
          {showSyncStatus ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
              <p role="status" className="flex items-center gap-2 text-zinc-700 dark:text-zinc-200">
                {offline.online ? <Wifi className="h-4 w-4" aria-hidden /> : <WifiOff className="h-4 w-4" aria-hidden />}
                {!offline.online
                  ? `Offline${offline.pending > 0 ? ` — ${offline.pending} pending` : ''}`
                  : offline.syncing
                    ? 'Syncing…'
                    : offline.conflicts > 0
                      ? `Conflicted — ${offline.conflicts} to review`
                      : offline.pending > 0
                        ? `Pending sync — ${offline.pending}`
                        : 'Synced'}
              </p>
              <span className="flex items-center gap-2">
                {offline.conflicts > 0 ? (
                  <Link to="/settings/offline" className="font-medium text-amber-700 underline dark:text-amber-400">Review conflicts</Link>
                ) : null}
                <button
                  type="button"
                  className={`${btnGhost} px-2 py-1 text-xs`}
                  disabled={offline.syncing || !workspaceId}
                  onClick={() => void offline.syncNow()}
                  aria-label="Sync now"
                >
                  <RefreshCw className="mr-1 inline h-3.5 w-3.5" aria-hidden /> Sync now
                </button>
              </span>
            </div>
          ) : null}
          {wsError && !workspaceId ? (
            <p role="alert" className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              Could not load workspaces ({wsError.message}). Check the API is running, then reload.
            </p>
          ) : null}
          {children ?? <Outlet />}
        </main>
      </div>

      {/* Mobile capture FAB — one interaction from any main screen */}
      <button
        type="button"
        onClick={() => openCapture('inbox')}
        aria-label="Quick capture"
        className="fixed right-4 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 flex h-12 w-12 items-center justify-center rounded-full bg-amber-700 text-white shadow-lg hover:bg-amber-800 md:hidden"
      >
        <Plus className="h-6 w-6" aria-hidden />
      </button>

      {/* Mobile bottom bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden dark:border-zinc-800 dark:bg-zinc-950"
      >
        <ul className="grid grid-cols-5">
          {bottomItems.map((item) => {
            const Icon = item.icon;
            if (item.to) {
              return (
                <li key={item.label}>
                  <NavLink
                    to={item.to}
                    className={({ isActive }) =>
                      `flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium ${isActive ? 'text-amber-700 dark:text-amber-400' : 'text-zinc-600 dark:text-zinc-400'}`
                    }
                  >
                    <span className="relative">
                      <Icon className="h-5 w-5" aria-hidden />
                      {item.to === '/inbox' && inboxCount > 0 ? (
                        <span className="absolute -right-2.5 -top-1 rounded-full bg-amber-600 px-1 text-[10px] font-semibold text-white" aria-label={`${inboxCount} waiting`}>{inboxCount}</span>
                      ) : null}
                    </span>
                    {item.label}
                  </NavLink>
                </li>
              );
            }
            return (
              <li key={item.label}>
                <button type="button" onClick={item.onClick} aria-haspopup="dialog" className="flex w-full flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  <Icon className="h-5 w-5" aria-hidden />
                  {item.label}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <Dialog open={moreOpen} title="More" onClose={() => setMoreOpen(false)}>
        <ul className="space-y-1">
          {SIDEBAR_NAV.filter((i) => !['/today', '/inbox', '/tasks', '/search'].includes(i.to)).map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.to}>
                <NavLink to={item.to} onClick={() => setMoreOpen(false)} className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800">
                  <Icon className="h-5 w-5" aria-hidden /> {item.label}
                </NavLink>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 space-y-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <button type="button" className={`${btnGhost} w-full justify-start`} onClick={() => openCapture('inbox')}>
            <Plus className="h-4 w-4" aria-hidden /> Quick capture
          </button>
          <button type="button" className={`${btnGhost} w-full justify-start`} onClick={() => { setMoreOpen(false); openPalette(); }}>
            <Search className="h-4 w-4" aria-hidden /> Command palette (Ctrl+K)
          </button>
          <button type="button" className={`${btnGhost} w-full justify-start`} onClick={requestSignOut}>
            <LogOut className="h-4 w-4" aria-hidden /> Sign out{user?.email ? ` (${user.email})` : ''}
          </button>
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirmSignOut}
        title="Sign out with unsynced changes?"
        message={`${unsyncedCount} unsynced or conflicted change${unsyncedCount === 1 ? '' : 's'} on this device will be lost when you sign out, because local caches are cleared for this account. Sign out anyway?`}
        confirmLabel="Sign out and clear"
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          void signOutUser();
        }}
      />

      <CaptureDialog key={`${captureKey}-${captureType}`} open={captureOpen} initialType={captureType} onClose={() => setCaptureOpen(false)} />
      <CommandPalette key={paletteKey} open={paletteOpen} onClose={() => setPaletteOpen(false)} onCapture={openCapture} />
    </div>
  );
}

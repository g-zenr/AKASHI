import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { Dialog } from '../components/Dialog';
import { inputCls } from '../components/ui';
import { useTheme } from '../theme/ThemeContext';
import { api } from '../api/client';

interface Action {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onCapture,
}: {
  open: boolean;
  onClose: () => void;
  onCapture: (type?: string) => void;
}) {
  const navigate = useNavigate();
  const { signOutUser } = useAuth();
  const { pref, setPref } = useTheme();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  // Parents remount this palette (key change) per opening, so state starts fresh.
  const actions = useMemo<Action[]>(() => {
    const go = (path: string) => () => {
      onClose();
      navigate(path);
    };
    return [
      { id: 'today', label: 'Go to Today', run: go('/today') },
      { id: 'inbox', label: 'Go to Inbox', run: go('/inbox') },
      { id: 'tasks', label: 'Go to Tasks', run: go('/tasks') },
      { id: 'notes', label: 'Go to Notes', run: go('/notes') },
      { id: 'projects', label: 'Go to Projects', run: go('/projects') },
      { id: 'calendar', label: 'Go to Calendar', run: go('/calendar') },
      { id: 'journal', label: 'Go to Journal', run: go('/journal') },
      { id: 'bookmarks', label: 'Go to Bookmarks', run: go('/library/bookmarks') },
      { id: 'documents', label: 'Go to Documents', run: go('/library/documents') },
      { id: 'graph', label: 'Go to Graph', run: go('/graph') },
      { id: 'decisions', label: 'Go to Decisions', run: go('/decisions') },
      { id: 'habits', label: 'Go to Habits', run: go('/habits') },
      { id: 'goals', label: 'Go to Goals', run: go('/goals') },
      { id: 'learning', label: 'Go to Learning', run: go('/learning') },
      { id: 'expenses', label: 'Go to Expenses', run: go('/expenses') },
      { id: 'analytics', label: 'Go to Analytics', run: go('/analytics') },
      { id: 'activity', label: 'Go to Activity', run: go('/activity') },
      { id: 'search', label: 'Search everything', run: go('/search') },
      { id: 'trash', label: 'Go to Trash', run: go('/trash') },
      { id: 'settings', label: 'Go to Settings', run: go('/settings') },
      { id: 'capture-inbox', label: 'Quick capture to Inbox', hint: 'C', run: () => { onClose(); onCapture('inbox'); } },
      { id: 'capture-task', label: 'Capture a task', run: () => { onClose(); onCapture('task'); } },
      { id: 'capture-note', label: 'Capture a note', run: () => { onClose(); onCapture('note'); } },
      { id: 'capture-project', label: 'Capture a project', run: () => { onClose(); onCapture('project'); } },
      {
        id: 'theme',
        label: `Theme: ${pref} — switch theme`,
        run: () => {
          const next = pref === 'dark' ? 'light' : pref === 'light' ? 'system' : 'dark';
          setPref(next);
          void api.patchMe({ theme: next }).catch(() => undefined);
          onClose();
        },
      },
      { id: 'logout', label: 'Sign out', run: () => { onClose(); void signOutUser(); } },
    ];
  }, [navigate, onClose, onCapture, pref, setPref, signOutUser]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => a.label.toLowerCase().includes(q));
  }, [actions, query]);

  const runActive = () => {
    const a = filtered[active];
    if (a) a.run();
  };

  return (
    <Dialog open={open} title="Command palette" onClose={onClose}>
      <label htmlFor="palette-input" className="sr-only">Command search</label>
      <input
        id="palette-input"
        data-autofocus
        className={inputCls}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            runActive();
          }
        }}
        placeholder="Jump to a screen or action…"
        role="combobox"
        aria-expanded={filtered.length > 0}
        aria-controls="palette-list"
        aria-activedescendant={filtered[active] ? `palette-${filtered[active].id}` : undefined}
      />
      <ul id="palette-list" role="listbox" aria-label="Commands" className="mt-3 max-h-72 overflow-y-auto">
        {filtered.map((a, i) => (
          <li key={a.id} id={`palette-${a.id}`} role="option" aria-selected={i === active}>
            <button
              type="button"
              className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm ${i === active ? 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50' : 'text-zinc-700 dark:text-zinc-200'}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => a.run()}
            >
              <span>{a.label}</span>
              {a.hint ? <kbd className="rounded border border-zinc-300 px-1 text-xs dark:border-zinc-700">{a.hint}</kbd> : null}
            </button>
          </li>
        ))}
        {filtered.length === 0 ? <li className="px-3 py-4 text-sm text-zinc-500">No matching commands.</li> : null}
      </ul>
    </Dialog>
  );
}

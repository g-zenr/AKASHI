import { Pin } from 'lucide-react';
import type { Item } from '../api/types';
import { dueLabel, formatDate, isDone } from '../lib/format';
import { useLocale } from '../locale/LocaleContext';
import { useOffline } from '../offline/OfflineContext';
import { viewForType } from '../views/registry';
import { badgeCls, listCls } from './ui';

export function priorityLabel(p: number | null): string | null {
  if (p === 3) return 'High';
  if (p === 2) return 'Medium';
  if (p === 1) return 'Low';
  return null;
}

export function humanStatus(status: string | null): string {
  if (!status) return 'No status';
  return status.replace(/_/g, ' ');
}

/** Default states (for example `recorded`, `todo`) say nothing on a row. */
export function isDefaultStatus(item: Item): boolean {
  const view = viewForType(item.type);
  if (view && item.status === view.defaultStatus) return true;
  if (item.type === 'document' && item.status === 'ready') return true;
  return false;
}

export function ItemRow({
  item,
  timezone,
  selected = false,
  onSelect,
  onToggleComplete,
  onTogglePin,
  syncState,
  showBodyPreview = false,
}: {
  item: Item;
  timezone: string;
  selected?: boolean;
  onSelect?: (item: Item) => void;
  onToggleComplete?: (item: Item) => void;
  onTogglePin?: (item: Item) => void;
  syncState?: 'pending' | 'conflict';
  showBodyPreview?: boolean;
}) {
  const locale = useLocale();
  const due = dueLabel(item.dueDate, timezone);
  const pl = priorityLabel(item.priority);
  const showStatus = item.status && !isDefaultStatus(item);
  return (
    <li
      className={`flex min-h-11 items-center gap-2 px-3 py-2 md:min-h-9 ${selected ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`}
      aria-current={selected ? 'true' : undefined}
    >
      {onToggleComplete && item.type === 'task' ? (
        <input
          type="checkbox"
          className="h-5 w-5 shrink-0 accent-amber-700"
          checked={isDone(item.status) || Boolean(item.completedAt)}
          onChange={() => onToggleComplete(item)}
          aria-label={`${isDone(item.status) ? 'Reopen' : 'Complete'} ${item.title || 'item'}`}
        />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
        <div className="flex min-w-0 items-center gap-2">
        {onSelect ? (
          <button type="button" onClick={() => onSelect(item)} className="min-w-0 flex-1 text-left">
            <span className={`block truncate text-sm font-medium ${isDone(item.status) ? 'text-zinc-500 line-through dark:text-zinc-400' : 'text-zinc-900 dark:text-zinc-50'}`}>
              {item.title || '(untitled)'}
            </span>
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">{item.title || '(untitled)'}</span>
        )}
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          {syncState === 'pending' ? <span className="font-medium text-amber-700 dark:text-amber-400">Pending sync</span> : null}
          {syncState === 'conflict' ? <span className="font-medium text-red-600 dark:text-red-400">Conflict</span> : null}
          {showStatus ? <span className={badgeCls}>{humanStatus(item.status)}</span> : null}
          {pl ? <span className={badgeCls}>{pl}</span> : null}
          {item.dueDate ? (
            <span className={due === 'Overdue' ? 'font-semibold text-red-600 dark:text-red-400' : undefined}>
              {due ?? formatDate(item.dueDate, timezone, locale)}
            </span>
          ) : null}
          {item.pinned && !onTogglePin ? (
            <span className="hidden items-center gap-1 min-[640px]:inline-flex" aria-label="Pinned">
              <Pin className="h-3.5 w-3.5 text-amber-700 dark:text-amber-400" aria-hidden fill="currentColor" />
            </span>
          ) : null}
          {item.tags.slice(0, 2).map((t) => (
            <span key={t} className={`${badgeCls} hidden sm:inline-flex`}>
              #{t}
            </span>
          ))}
        </span>
        </div>
        {showBodyPreview && item.body ? <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">{item.body}</p> : null}
      </div>
      {onTogglePin ? (
        <button
          type="button"
          onClick={() => onTogglePin(item)}
          aria-pressed={item.pinned}
          aria-label={item.pinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
          className={`shrink-0 rounded-md p-1.5 ${item.pinned ? 'text-amber-700 dark:text-amber-400' : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'}`}
        >
          <Pin className="h-4 w-4" aria-hidden fill={item.pinned ? 'currentColor' : 'none'} />
        </button>
      ) : null}
    </li>
  );
}

export function ItemList({
  items,
  timezone,
  selectedId,
  onSelect,
  onToggleComplete,
  onTogglePin,
  label,
  showBodyPreview = false,
}: {
  items: Item[];
  timezone: string;
  selectedId?: string | null;
  onSelect?: (item: Item) => void;
  onToggleComplete?: (item: Item) => void;
  onTogglePin?: (item: Item) => void;
  label?: string;
  showBodyPreview?: boolean;
}) {
  const offline = useOffline();
  const pendingIds = new Set(offline.queue.filter((q) => q.status === 'pending').map((q) => q.mutation.id).filter(Boolean) as string[]);
  const conflictIds = new Set(offline.conflictList.map((c) => c.id));
  return (
    <ul className={`${listCls} h-full divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800`} aria-label={label}>
      {items.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          timezone={timezone}
          selected={selectedId === item.id}
          onSelect={onSelect}
          onToggleComplete={onToggleComplete}
          onTogglePin={onTogglePin}
          syncState={conflictIds.has(item.id) ? 'conflict' : pendingIds.has(item.id) ? 'pending' : undefined}
          showBodyPreview={showBodyPreview}
        />
      ))}
    </ul>
  );
}

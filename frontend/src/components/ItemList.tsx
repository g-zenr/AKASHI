import { Pin } from 'lucide-react';
import type { Item } from '../api/types';
import { dueLabel, formatDate, isDone } from '../lib/format';
import { badgeCls, cardCls } from './ui';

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

export function ItemRow({
  item,
  timezone,
  selected = false,
  onSelect,
  onToggleComplete,
  onTogglePin,
}: {
  item: Item;
  timezone: string;
  selected?: boolean;
  onSelect?: (item: Item) => void;
  onToggleComplete?: (item: Item) => void;
  onTogglePin?: (item: Item) => void;
}) {
  const due = dueLabel(item.dueDate, timezone);
  const pl = priorityLabel(item.priority);
  return (
    <li
      className={`${cardCls} flex items-start gap-3 px-3.5 py-3 ${selected ? 'ring-2 ring-amber-600 dark:ring-amber-500' : ''}`}
    >
      {onToggleComplete && item.type === 'task' ? (
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 shrink-0 accent-amber-700"
          checked={isDone(item.status) || Boolean(item.completedAt)}
          onChange={() => onToggleComplete(item)}
          aria-label={`${isDone(item.status) ? 'Reopen' : 'Complete'} ${item.title || 'item'}`}
        />
      ) : null}
      <div className="min-w-0 flex-1">
        {onSelect ? (
          <button type="button" onClick={() => onSelect(item)} className="block w-full text-left">
            <span className={`block truncate font-medium ${isDone(item.status) ? 'text-zinc-400 line-through dark:text-zinc-500' : 'text-zinc-900 dark:text-zinc-50'}`}>
              {item.title || '(untitled)'}
            </span>
          </button>
        ) : (
          <span className="block truncate font-medium text-zinc-900 dark:text-zinc-50">{item.title || '(untitled)'}</span>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          <span className={badgeCls}>{humanStatus(item.status)}</span>
          {pl ? <span className={badgeCls}>{pl} priority</span> : null}
          {item.dueDate ? (
            <span className={due === 'Overdue' ? 'font-semibold text-red-600 dark:text-red-400' : undefined}>
              {due ?? formatDate(item.dueDate, timezone)}
            </span>
          ) : null}
          {item.tags.map((t) => (
            <span key={t} className={badgeCls}>
              #{t}
            </span>
          ))}
        </div>
        {item.body ? <p className="mt-1 line-clamp-2 text-sm text-zinc-500 dark:text-zinc-400">{item.body}</p> : null}
      </div>
      {onTogglePin ? (
        <button
          type="button"
          onClick={() => onTogglePin(item)}
          aria-pressed={item.pinned}
          aria-label={item.pinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
          className={`shrink-0 rounded-md p-1.5 ${item.pinned ? 'text-amber-700 dark:text-amber-400' : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'}`}
        >
          <Pin className="h-4.5 w-4.5" aria-hidden fill={item.pinned ? 'currentColor' : 'none'} />
        </button>
      ) : item.pinned ? (
        <Pin className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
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
}: {
  items: Item[];
  timezone: string;
  selectedId?: string | null;
  onSelect?: (item: Item) => void;
  onToggleComplete?: (item: Item) => void;
  onTogglePin?: (item: Item) => void;
  label?: string;
}) {
  return (
    <ul className="space-y-2" aria-label={label}>
      {items.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          timezone={timezone}
          selected={selectedId === item.id}
          onSelect={onSelect}
          onToggleComplete={onToggleComplete}
          onTogglePin={onTogglePin}
        />
      ))}
    </ul>
  );
}

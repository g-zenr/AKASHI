import type { Item, Link } from '../api/types';
import { isDone } from './format';

export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: 'backlog', label: 'Backlog' },
  { status: 'todo', label: 'To do' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'in_review', label: 'In review' },
  { status: 'done', label: 'Done' },
];

export const VISIBLE_COLUMNS = TASK_COLUMNS;

export function isTaskStatus(s: string | null | undefined): s is TaskStatus {
  return Boolean(s && (TASK_STATUSES as readonly string[]).includes(s));
}

/** Map any stored task status (including legacy spellings) to a board column. */
export function taskColumn(status: string | null | undefined): TaskStatus {
  if (isTaskStatus(status)) return status;
  if (isDone(status ?? null)) return 'done';
  const s = (status ?? '').toLowerCase();
  if (s.includes('progress') || s.includes('doing') || s.includes('active')) return 'in_progress';
  if (s.includes('review')) return 'in_review';
  if (s.includes('backlog')) return 'backlog';
  return 'todo';
}

export function sortForColumn(tasks: Item[]): Item[] {
  return [...tasks].sort((a, b) => {
    const pa = a.position ?? Number.POSITIVE_INFINITY;
    const pb = b.position ?? Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa - pb;
    const byCreated = String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
    if (byCreated !== 0) return byCreated;
    return a.id.localeCompare(b.id);
  });
}

export function tasksInColumn(tasks: Item[], status: TaskStatus): Item[] {
  return sortForColumn(tasks.filter((t) => taskColumn(t.status) === status));
}

/** Fractional position between two neighbours (either may be missing). */
export function positionBetween(prev: number | null, next: number | null): number {
  if (prev === null && next === null) return 1024;
  if (prev === null) return (next as number) - 1024;
  if (next === null) return prev + 1024;
  return prev + (next - prev) / 2;
}

export interface BoardMove {
  status: TaskStatus;
  position: number;
}

/**
 * Compute the status+position for dropping `itemId` into `targetStatus`
 * at `targetIndex` (index within the target column excluding the item).
 */
export function computeMove(tasks: Item[], itemId: string, targetStatus: TaskStatus, targetIndex: number): BoardMove | null {
  const item = tasks.find((t) => t.id === itemId);
  if (!item) return null;
  const column = tasksInColumn(tasks.filter((t) => t.id !== itemId), targetStatus);
  const idx = Math.max(0, Math.min(column.length, targetIndex));
  const prev = column[idx - 1] ?? null;
  const next = column[idx] ?? null;
  return {
    status: targetStatus,
    position: positionBetween(prev?.position ?? null, next?.position ?? null),
  };
}

/** Index of an item within its column (excluding itself), sorted order. */
export function indexInColumn(tasks: Item[], itemId: string): number {
  const item = tasks.find((t) => t.id === itemId);
  if (!item) return 0;
  const column = tasksInColumn(tasks.filter((t) => t.id !== itemId), taskColumn(item.status));
  return column.findIndex((t) => t.id === itemId);
}

export function subtaskProgress(tasks: Item[], parentId: string): { done: number; total: number } {
  const subs = tasks.filter((t) => t.parentId === parentId);
  return { done: subs.filter((t) => isDone(t.status) || Boolean(t.completedAt)).length, total: subs.length };
}

/** Tasks blocked by an unfinished depends_on target. */
export function blockedTaskIds(
  tasks: Item[],
  links: Pick<Link, 'sourceId' | 'targetId' | 'relation'>[],
): Set<string> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const blocked = new Set<string>();
  for (const link of links) {
    if (link.relation !== 'depends_on') continue;
    const target = byId.get(link.targetId);
    if (target && !isDone(target.status) && !target.completedAt) blocked.add(link.sourceId);
  }
  return blocked;
}

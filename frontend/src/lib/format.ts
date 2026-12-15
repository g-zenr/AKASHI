export function todayInTz(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

import { resolveLocale } from './locale';

export function formatDate(value: string | null, tz?: string, locale?: string): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value.slice(0, 10);
  try {
    return new Intl.DateTimeFormat(resolveLocale(locale), {
      timeZone: tz || undefined,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(d);
  } catch {
    return value.slice(0, 10);
  }
}

export function formatDateTime(value: string | null, tz?: string, locale?: string): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(resolveLocale(locale), {
      timeZone: tz || undefined,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  } catch {
    return value;
  }
}

export function dueLabel(dueDate: string | null, tz: string): string | null {
  if (!dueDate) return null;
  const today = todayInTz(tz);
  if (dueDate < today) return 'Overdue';
  if (dueDate === today) return 'Due today';
  return `Due ${dueDate}`;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'Something went wrong.';
}

export const DONE_STATUSES = ['done', 'completed', 'complete', 'closed', 'achieved'];
export function isDone(status: string | null): boolean {
  return Boolean(status && DONE_STATUSES.includes(status.toLowerCase()));
}

export function taskBucket(status: string | null): 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'cancelled' {
  if (isDone(status)) return 'done';
  const s = (status ?? '').toLowerCase();
  if (s === 'cancelled') return 'cancelled';
  if (s === 'backlog') return 'backlog';
  if (s === 'in_review') return 'in_review';
  if (s.includes('progress') || s.includes('doing') || s.includes('active')) return 'in_progress';
  return 'todo';
}

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { Item } from '../api/types';
import { btnPrimary, inputCls, labelCls } from './ui';

export interface ItemFormValues {
  title: string;
  body: string;
  status: string;
  priority: number;
  pinned: boolean;
  dueDate: string;
  startDate: string;
  tags: string[];
  projectId: string;
  recurrenceFreq: string;
  recurrenceInterval: number;
}

export function extractRecurrence(item: Item | null | undefined): { freq: string; interval: number } {
  const r = item?.data?.recurrence;
  if (r && typeof r === 'object') {
    const rec = r as Record<string, unknown>;
    if (typeof rec.rrule === 'string') {
      const freqMatch = /FREQ=(DAILY|WEEKLY|MONTHLY)/i.exec(rec.rrule);
      const intMatch = /INTERVAL=(\d+)/i.exec(rec.rrule);
      return {
        freq: freqMatch ? freqMatch[1].toLowerCase() : 'none',
        interval: intMatch ? Math.max(1, Number(intMatch[1])) : 1,
      };
    }
    return {
      freq: typeof rec.freq === 'string' ? rec.freq : 'none',
      interval: typeof rec.interval === 'number' ? rec.interval : 1,
    };
  }
  return { freq: 'none', interval: 1 };
}

export function valuesToData(values: ItemFormValues, base: Record<string, unknown> = {}): Record<string, unknown> {
  const data = { ...base };
  if (values.recurrenceFreq && values.recurrenceFreq !== 'none') {
    const prev =
      base.recurrence && typeof base.recurrence === 'object'
        ? (base.recurrence as Record<string, unknown>)
        : {};
    data.recurrence = {
      ...prev,
      rrule: `FREQ=${values.recurrenceFreq.toUpperCase()};INTERVAL=${values.recurrenceInterval || 1}`,
    };
  } else {
    delete data.recurrence;
  }
  return data;
}

export function valuesFromItem(item: Item | null | undefined, defaultStatus: string): ItemFormValues {
  const rec = extractRecurrence(item);
  return {
    title: item?.title ?? '',
    body: item?.body ?? '',
    status: item?.status ?? defaultStatus,
    priority: item?.priority ?? 0,
    pinned: item?.pinned ?? false,
    dueDate: item?.dueDate ?? '',
    startDate: item?.startDate ?? '',
    tags: item?.tags ?? [],
    projectId: item?.projectId ?? '',
    recurrenceFreq: rec.freq,
    recurrenceInterval: rec.interval,
  };
}

export function ItemForm({
  initialItem,
  defaultStatus,
  statuses,
  projects,
  showRecurrence = false,
  showBody = true,
  submitLabel,
  pendingLabel = 'Saving…',
  isPending = false,
  onSubmit,
  children,
}: {
  initialItem?: Item | null;
  defaultStatus: string;
  statuses: string[];
  projects?: { id: string; name: string }[];
  showRecurrence?: boolean;
  showBody?: boolean;
  submitLabel: string;
  pendingLabel?: string;
  isPending?: boolean;
  onSubmit: (values: ItemFormValues) => void;
  /** Domain-specific fields rendered inside the form before the submit button. */
  children?: ReactNode;
}) {
  const uid = useId().replace(/:/g, '');
  const fid = (n: string) => `${uid}-${n}`;
  const [v, setV] = useState<ItemFormValues>(() => valuesFromItem(initialItem, defaultStatus));
  const [tagsText, setTagsText] = useState(() => (initialItem?.tags ?? []).join(', '));
  const set = <K extends keyof ItemFormValues>(k: K, val: ItemFormValues[K]) =>
    setV((prev) => ({ ...prev, [k]: val }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const tags = tagsText.split(',').map((t) => t.trim()).filter(Boolean);
    onSubmit({ ...v, title: v.title.trim(), tags });
  };

  const statusOptions = Array.from(new Set([v.status, ...statuses])).filter(Boolean);

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div>
        <label htmlFor={fid('title')} className={labelCls}>Title</label>
        <input
          id={fid('title')}
          data-autofocus
          className={inputCls}
          value={v.title}
          onChange={(e) => set('title', e.target.value)}
          required
          placeholder="Title"
        />
      </div>
      {showBody ? (
        <div>
          <label htmlFor={fid('body')} className={labelCls}>Body</label>
          <textarea
            id={fid('body')}
            className={inputCls}
            rows={3}
            value={v.body}
            onChange={(e) => set('body', e.target.value)}
            placeholder="Notes, context, details…"
          />
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={fid('status')} className={labelCls}>Status</label>
          <select id={fid('status')} className={inputCls} value={v.status} onChange={(e) => set('status', e.target.value)}>
            {statusOptions.map((s) => (
              <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={fid('priority')} className={labelCls}>Priority</label>
          <select
            id={fid('priority')}
            className={inputCls}
            value={v.priority}
            onChange={(e) => set('priority', Number(e.target.value))}
          >
            <option value={0}>None</option>
            <option value={1}>Low</option>
            <option value={2}>Medium</option>
            <option value={3}>High</option>
          </select>
        </div>
      </div>
      {projects ? (
        <div>
          <label htmlFor={fid('project')} className={labelCls}>Project</label>
          <select id={fid('project')} className={inputCls} value={v.projectId} onChange={(e) => set('projectId', e.target.value)}>
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name || p.id}</option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={fid('duedate')} className={labelCls}>Due date</label>
          <input id={fid('duedate')} type="date" className={inputCls} value={v.dueDate} onChange={(e) => set('dueDate', e.target.value)} />
        </div>
        <div>
          <label htmlFor={fid('startdate')} className={labelCls}>Start date</label>
          <input id={fid('startdate')} type="date" className={inputCls} value={v.startDate} onChange={(e) => set('startDate', e.target.value)} />
        </div>
      </div>
      {showRecurrence ? (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={fid('recurrence')} className={labelCls}>Recurrence</label>
            <select id={fid('recurrence')} className={inputCls} value={v.recurrenceFreq} onChange={(e) => set('recurrenceFreq', e.target.value)}>
              <option value="none">Does not repeat</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>
          <div>
            <label htmlFor={fid('interval')} className={labelCls}>Every</label>
            <input
              id={fid('interval')}
              type="number"
              min={1}
              className={inputCls}
              value={v.recurrenceInterval}
              onChange={(e) => set('recurrenceInterval', Math.max(1, Number(e.target.value) || 1))}
            />
          </div>
        </div>
      ) : null}
      <div>
        <label htmlFor={fid('tags')} className={labelCls}>Tags (comma separated)</label>
        <input id={fid('tags')} className={inputCls} value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="research, urgent" />
      </div>
      <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <input type="checkbox" className="h-4 w-4 accent-amber-700" checked={v.pinned} onChange={(e) => set('pinned', e.target.checked)} />
        Pinned
      </label>
      {children}
      <button type="submit" className={btnPrimary} disabled={isPending}>
        {isPending ? pendingLabel : submitLabel}
      </button>
    </form>
  );
}

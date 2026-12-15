import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin, { type DateClickArg } from '@fullcalendar/interaction';
import type { DatesSetArg, EventClickArg, EventDropArg, EventInput } from '@fullcalendar/core';
import {
  BookOpen,
  Calendar as CalendarIcon,
  CheckSquare,
  Clock,
  Flag,
  FolderKanban,
  Scale,
  Sparkles,
  Target,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../api/client';
import { useCalendar, useItems } from '../api/hooks';
import type { CalendarEntry, Item, ItemInput } from '../api/types';
import { Dialog } from '../components/Dialog';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader, Toast, Toolbar, ToolbarField } from '../components/States';
import { badgeCls, btnGhost, btnPrimary, cardCls, inputCls, labelCls, listCls, sectionHeadingCls } from '../components/ui';
import { addDaysISO, rangeDayCount } from '../lib/dates';
import { errorMessage, formatDate, formatDateTime, todayInTz } from '../lib/format';
import { holidaysInRange, holidayNotesForRange } from '../lib/holidays';
import { utcToZonedWall, zonedWallToUtc } from '../lib/dates';
import { useLocale } from '../locale/LocaleContext';
import { submitItemMutation } from '../offline/client';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { routeForItem } from '../views/registry';

type ViewName = 'dayGridMonth' | 'timeGridWeek' | 'timeGridDay';
type FormMode = 'create' | 'edit-series' | 'edit-occurrence';

interface FormState {
  title: string;
  allDay: boolean;
  startValue: string;
  endValue: string;
  freq: string;
  interval: number;
}

export const CALENDAR_TYPES: { type: string; label: string; icon: LucideIcon }[] = [
  { type: 'event', label: 'Event', icon: CalendarIcon },
  { type: 'task', label: 'Task', icon: CheckSquare },
  { type: 'journal', label: 'Journal', icon: BookOpen },
  { type: 'goal', label: 'Goal', icon: Target },
  { type: 'milestone', label: 'Milestone', icon: Flag },
  { type: 'decision', label: 'Decision review', icon: Scale },
  { type: 'session', label: 'Learning session', icon: Clock },
  { type: 'expense', label: 'Expense', icon: Wallet },
  { type: 'project', label: 'Project', icon: FolderKanban },
  { type: 'holiday', label: 'Holiday', icon: Sparkles },
];

const TYPE_LABEL = new Map(CALENDAR_TYPES.map((t) => [t.type, t.label]));
const TYPE_ICON = new Map<string, LucideIcon>(CALENDAR_TYPES.map((t) => [t.type, t.icon]));

/** Solid fills with white (or dark-on-pale for holidays) text keep >= 4.5:1. */
export const CALENDAR_ENTRY_STYLES: Record<string, { backgroundColor: string; borderColor: string; color: string }> = {
  event: { backgroundColor: '#b45309', borderColor: '#92400e', color: '#ffffff' },
  task: { backgroundColor: '#0369a1', borderColor: '#075985', color: '#ffffff' },
  journal: { backgroundColor: '#6d28d9', borderColor: '#5b21b6', color: '#ffffff' },
  goal: { backgroundColor: '#047857', borderColor: '#065f46', color: '#ffffff' },
  milestone: { backgroundColor: '#be123c', borderColor: '#9f1239', color: '#ffffff' },
  decision: { backgroundColor: '#334155', borderColor: '#1e293b', color: '#ffffff' },
  session: { backgroundColor: '#0e7490', borderColor: '#155e75', color: '#ffffff' },
  expense: { backgroundColor: '#3f6212', borderColor: '#365314', color: '#ffffff' },
  project: { backgroundColor: '#4338ca', borderColor: '#3730a3', color: '#ffffff' },
  holiday: { backgroundColor: '#fef3c7', borderColor: '#d97706', color: '#78350f' },
};

const CALENDAR_VIEW_KEY = 'akashi-calendar-view';

function storedView(): ViewName {
  try {
    const v = localStorage.getItem(CALENDAR_VIEW_KEY);
    if (v === 'dayGridMonth' || v === 'timeGridWeek' || v === 'timeGridDay') return v;
  } catch {
    /* storage unavailable */
  }
  return 'dayGridMonth';
}

function isSmallScreen(): boolean {
  try {
    return window.matchMedia('(max-width: 767px)').matches;
  } catch {
    return false;
  }
}

function parseRecurrence(item: Item | null | undefined): { freq: string; interval: number } {
  const r = item?.data?.recurrence;
  if (r && typeof r === 'object') {
    const rec = r as Record<string, unknown>;
    if (typeof rec.rrule === 'string') {
      const f = /FREQ=(DAILY|WEEKLY|MONTHLY)/i.exec(rec.rrule);
      const i = /INTERVAL=(\d+)/i.exec(rec.rrule);
      return { freq: f ? f[1].toLowerCase() : 'none', interval: i ? Math.max(1, Number(i[1])) : 1 };
    }
  }
  return { freq: 'none', interval: 1 };
}

function recurrenceOf(item: Item): Record<string, unknown> {
  const r = item.data.recurrence;
  return r && typeof r === 'object' ? (r as Record<string, unknown>) : {};
}

export function entryLocalStart(entry: CalendarEntry, tz: string): string {
  if (entry.startAt) return utcToZonedWall(entry.startAt, tz).slice(0, 10);
  return entry.startDate ?? entry.occurrence;
}

export function entryLocalEnd(entry: CalendarEntry, tz: string): string {
  if (entry.endAt) return utcToZonedWall(entry.endAt, tz).slice(0, 10);
  return entry.endDate ?? entry.startDate ?? entry.occurrence;
}

export function entryCoversDate(entry: CalendarEntry, tz: string, date: string): boolean {
  return entryLocalStart(entry, tz) <= date && date <= entryLocalEnd(entry, tz);
}

function dayDelta(from: string, to: string): number {
  if (to >= from) return rangeDayCount(from, to) - 1;
  return -(rangeDayCount(to, from) - 1);
}

function shiftWall(wall: string, delta: number, tz: string): string {
  const datePart = addDaysISO(wall.slice(0, 10), delta);
  return zonedWallToUtc(`${datePart}${wall.slice(10)}`, tz);
}

function storedHiddenTypes(): string[] {
  try {
    const raw = localStorage.getItem('akashi-calendar-hidden-types');
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function storedProjectFilter(): string {
  try {
    return localStorage.getItem('akashi-calendar-project') ?? '';
  } catch {
    return '';
  }
}

interface RescheduleUndo {
  run: () => Promise<void>;
}

export default function CalendarScreen() {
  const locale = useLocale();
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const today = todayInTz(tz);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const calendarRef = useRef<FullCalendar>(null);
  const calendarWrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ViewName>(storedView);

  useEffect(() => {
    calendarWrapRef.current?.querySelectorAll('.fc-icon').forEach((el) => {
      el.setAttribute('aria-hidden', 'true');
      el.removeAttribute('role');
    });
    // FullCalendar labels each month cell with only its day number, so the
    // events inside the cell fall outside its accessible name (axe
    // label-content-name-mismatch). Let the name come from the content.
    calendarWrapRef.current?.querySelectorAll('.fc-daygrid-day').forEach((el) => {
      el.removeAttribute('aria-labelledby');
    });
  });
  const [range, setRange] = useState(() => {
    const monday = addDaysISO(today, -7);
    return { from: monday, to: addDaysISO(today, 21) };
  });
  const [selectedEntry, setSelectedEntry] = useState<CalendarEntry | null>(null);
  const [openDismissedFor, setOpenDismissedFor] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<FormMode | null>(null);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [form, setForm] = useState<FormState>({
    title: '',
    allDay: false,
    startValue: `${today}T09:00`,
    endValue: `${today}T10:00`,
    freq: 'none',
    interval: 1,
  });
  const [message, setMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [hiddenTypes, setHiddenTypes] = useState<string[]>(storedHiddenTypes);
  const [smallScreen, setSmallScreen] = useState(isSmallScreen);
  const [typesOpen, setTypesOpen] = useState(false);
  const [projectFilter, setProjectFilter] = useState<string>(storedProjectFilter);
  const [dayDate, setDayDate] = useState<string | null>(null);
  const [dayTaskTitle, setDayTaskTitle] = useState('');
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [undoReschedule, setUndoReschedule] = useState<RescheduleUndo | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('akashi-calendar-hidden-types', JSON.stringify(hiddenTypes));
    } catch {
      /* ignore */
    }
  }, [hiddenTypes]);

  useEffect(() => {
    try {
      localStorage.setItem('akashi-calendar-project', projectFilter);
    } catch {
      /* ignore */
    }
  }, [projectFilter]);

  useEffect(() => {
    try {
      const mq = window.matchMedia('(max-width: 767px)');
      const onChange = () => setSmallScreen(mq.matches);
      onChange();
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    } catch {
      return undefined;
    }
  }, []);

  const showTypeFilters = !smallScreen || typesOpen;

  const calendarQuery = useCalendar(workspaceId, range.from, range.to);
  const projectsQuery = useItems(workspaceId, 'projects', { limit: 100 });
  const projects = (projectsQuery.data?.items ?? []).map((p) => ({ id: p.id, name: p.title || p.id }));

  const holidayEntries = useMemo<CalendarEntry[]>(
    () =>
      holidaysInRange(range.from, range.to).map((hh) => ({
        itemId: `holiday:${hh.date}:${hh.name}`,
        type: 'holiday',
        title: hh.name,
        startAt: null,
        endAt: null,
        startDate: hh.date,
        endDate: hh.date,
        allDay: true,
        recurring: false,
        occurrence: hh.date,
        status: hh.kind,
        projectId: null,
        projectName: null,
        parentId: null,
        holidayKind: hh.kind,
      })),
    [range],
  );

  const allEntries = useMemo(() => [...(calendarQuery.data ?? []), ...holidayEntries], [calendarQuery.data, holidayEntries]);

  const entries = useMemo(() => {
    let out = allEntries.filter((e) => !hiddenTypes.includes(e.type));
    if (projectFilter === '__none__') {
      out = out.filter((e) => e.type !== 'holiday' && !e.projectId);
    } else if (projectFilter) {
      out = out.filter((e) => e.type !== 'holiday' && e.projectId === projectFilter);
    }
    return out;
  }, [allEntries, hiddenTypes, projectFilter]);

  // ?open=<id> from search/graph/activity links selects the matching entry
  // until the user picks something else.
  const openId = params.get('open');
  const openEntry = openId && openDismissedFor !== openId
    ? allEntries.find((e) => e.itemId === openId) ?? null
    : null;
  const selected = selectedEntry ?? openEntry;
  const selectEntry = (e: CalendarEntry) => {
    setSelectedEntry(e);
    setRescheduleDate(entryLocalStart(e, tz));
  };

  const fcEvents = useMemo<EventInput[]>(
    () =>
      entries.map((e) => {
        const style = CALENDAR_ENTRY_STYLES[e.type] ?? CALENDAR_ENTRY_STYLES.event;
        return {
          id: `${e.itemId}:${e.occurrence}`,
          title: e.title,
          // Naive wall-time strings in the workspace timezone: offset (Z)
          // strings make FullCalendar label times in UTC (01:00Z -> "1a").
          start: e.allDay ? (e.startDate ?? e.occurrence) : e.startAt ? utcToZonedWall(e.startAt, tz) : (e.startDate ?? e.occurrence),
          end: e.allDay ? (e.endDate ? addDaysISO(e.endDate, 1) : undefined) : e.endAt ? utcToZonedWall(e.endAt, tz) : undefined,
          allDay: e.allDay,
          display: 'block',
          editable: e.type === 'task' || e.type === 'event',
          backgroundColor: style.backgroundColor,
          borderColor: style.borderColor,
          textColor: style.color,
          extendedProps: { entry: e },
          className: `akashi-cal-${e.type}${e.type === 'holiday' ? ' akashi-holiday-event' : ''}`,
        };
      }),
    [entries, tz],
  );

  const holidayDates = useMemo(
    () => new Set(entries.filter((e) => e.type === 'holiday').map((e) => (e.startDate ?? e.occurrence).slice(0, 10))),
    [entries],
  );

  const invalidateCalendar = () => {
    if (workspaceId) {
      void qc.invalidateQueries({ queryKey: ['calendar', workspaceId] });
      void qc.invalidateQueries({ queryKey: ['items', workspaceId, 'events'] });
      void qc.invalidateQueries({ queryKey: ['items', workspaceId, 'tasks'] });
      void qc.invalidateQueries({ queryKey: ['items', workspaceId, 'projects'] });
      void qc.invalidateQueries({ queryKey: ['dashboard', workspaceId] });
    }
  };

  const handleDatesSet = (arg: DatesSetArg) => {
    const from = arg.startStr.slice(0, 10);
    let to = addDaysISO(arg.endStr.slice(0, 10), -1);
    if (rangeDayCount(from, to) > 366) to = addDaysISO(from, 365);
    setRange((prev) => (prev.from === from && prev.to === to ? prev : { from, to }));
  };

  const changeView = (next: ViewName) => {
    setView(next);
    try {
      localStorage.setItem(CALENDAR_VIEW_KEY, next);
    } catch {
      /* storage unavailable */
    }
  };

  const openCreate = (startValue: string, allDay: boolean) => {
    setEditingItem(null);
    setFormMode('create');
    setFormError(null);
    setForm({
      title: '',
      allDay,
      startValue: allDay ? startValue.slice(0, 10) : startValue.includes('T') ? startValue.slice(0, 16) : `${startValue.slice(0, 10)}T09:00`,
      endValue: allDay ? startValue.slice(0, 10) : startValue.includes('T') ? startValue.slice(0, 16) : `${startValue.slice(0, 10)}T10:00`,
      freq: 'none',
      interval: 1,
    });
  };

  const openEdit = async (entry: CalendarEntry, mode: FormMode) => {
    if (!workspaceId || entry.type !== 'event') return;
    setFormError(null);
    try {
      const item = await api.getItem(workspaceId, 'events', entry.itemId);
      setEditingItem(item);
      setFormMode(mode);
      const rec = parseRecurrence(item);
      if (entry.allDay) {
        const start = mode === 'edit-occurrence' ? entry.startDate ?? entry.occurrence : item.startDate ?? entry.occurrence;
        setForm({
          title: mode === 'edit-occurrence' ? entry.title : item.title,
          allDay: true,
          startValue: start,
          endValue: typeof item.data.endDate === 'string' ? item.data.endDate : start,
          freq: rec.freq,
          interval: rec.interval,
        });
      } else {
        const startAt = mode === 'edit-occurrence' ? (entry.startAt ?? item.startAt ?? '') : (item.startAt ?? entry.startAt ?? '');
        const endAt = mode === 'edit-occurrence' ? (entry.endAt ?? item.endAt ?? '') : (item.endAt ?? entry.endAt ?? '');
        setForm({
          title: mode === 'edit-occurrence' ? entry.title : item.title,
          allDay: false,
          startValue: startAt ? utcToZonedWall(startAt, tz) : `${today}T09:00`,
          endValue: endAt ? utcToZonedWall(endAt, tz) : `${today}T10:00`,
          freq: rec.freq,
          interval: rec.interval,
        });
      }
    } catch (e) {
      setMessage(errorMessage(e));
    }
  };

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!workspaceId) throw new Error('No workspace selected');
      const title = form.title.trim();
      if (!title) throw new Error('Give the event a title.');
      if (form.endValue < form.startValue) throw new Error('End must be at or after the start.');
      const data: Record<string, unknown> = {};
      if (formMode === 'create' || formMode === 'edit-series') {
        if (form.freq !== 'none') {
          const base = editingItem ? recurrenceOf(editingItem) : {};
          data.recurrence = {
            ...base,
            rrule: `FREQ=${form.freq.toUpperCase()};INTERVAL=${Math.max(1, form.interval || 1)}`,
          };
        }
        if (form.allDay) data.endDate = form.endValue.slice(0, 10);
      }
      let startAt: string | null = null;
      let endAt: string | null = null;
      let startDate: string | null = null;
      if (form.allDay) {
        startDate = form.startValue.slice(0, 10);
      } else {
        startAt = zonedWallToUtc(form.startValue, tz);
        endAt = zonedWallToUtc(form.endValue, tz);
      }

      if (formMode === 'create') {
        return api.createItem(workspaceId, 'events', {
          title,
          status: 'scheduled',
          startAt,
          endAt,
          startDate,
          data,
        });
      }
      if (!editingItem) throw new Error('No event selected');
      if (formMode === 'edit-occurrence' && selected) {
        const prev = recurrenceOf(editingItem);
        const overrides = (prev.overrides && typeof prev.overrides === 'object' ? (prev.overrides as Record<string, unknown>) : {}) as Record<string, unknown>;
        const override: Record<string, unknown> = { title };
        if (startAt) override.startAt = startAt;
        if (endAt) override.endAt = endAt;
        data.recurrence = { ...prev, overrides: { ...overrides, [selected.occurrence]: override } };
        return api.patchItem(workspaceId, 'events', editingItem.id, { title: editingItem.title, data, version: editingItem.version });
      }
      return api.patchItem(workspaceId, 'events', editingItem.id, {
        title,
        startAt,
        endAt,
        startDate,
        data: { ...editingItem.data, ...data },
        version: editingItem.version,
      });
    },
    onSuccess: () => {
      setFormMode(null);
      setEditingItem(null);
      setMessage(
        formMode === 'edit-occurrence'
          ? 'Only this occurrence was changed. The rest of the series is untouched.'
          : formMode === 'edit-series'
            ? 'Event updated.'
            : 'Event created.',
      );
      invalidateCalendar();
    },
    onError: (e) => setFormError(errorMessage(e)),
  });

  const skipMut = useMutation({
    mutationFn: async (entry: CalendarEntry) => {
      if (!workspaceId) throw new Error('No workspace selected');
      const item = await api.getItem(workspaceId, 'events', entry.itemId);
      const prev = recurrenceOf(item);
      const exdates = new Set(Array.isArray(prev.exdates) ? (prev.exdates as unknown[]).filter((x): x is string => typeof x === 'string') : []);
      exdates.add(entry.occurrence);
      return api.patchItem(workspaceId, 'events', item.id, {
        data: { ...item.data, recurrence: { ...prev, exdates: Array.from(exdates).sort() } },
        version: item.version,
      });
    },
    onSuccess: () => {
      setSelectedEntry(null); setOpenDismissedFor(params.get('open'));
      setMessage('This occurrence was skipped. Other occurrences are unchanged.');
      invalidateCalendar();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const rescheduleEntry = async (
    entry: CalendarEntry,
    opts: { targetDate?: string; startAt?: string; endAt?: string },
  ): Promise<boolean> => {
    if (!workspaceId) return false;
    try {
      if (entry.type === 'task') {
        const item = await api.getItem(workspaceId, 'tasks', entry.itemId);
        const origin = entryLocalStart(entry, tz);
        const target = opts.targetDate ?? origin;
        const delta = dayDelta(origin, target);
        const patch: ItemInput = {};
        const reverse: ItemInput = {};
        if (item.startDate) {
          patch.startDate = opts.startAt ? utcToZonedWall(opts.startAt, tz).slice(0, 10) : addDaysISO(item.startDate, delta);
          reverse.startDate = item.startDate;
        }
        if (item.dueDate) {
          patch.dueDate = opts.endAt && item.startAt ? utcToZonedWall(opts.endAt, tz).slice(0, 10) : addDaysISO(item.dueDate, delta);
          reverse.dueDate = item.dueDate;
        }
        if (!item.startDate && !item.dueDate && item.startAt) {
          const newStart = opts.startAt ?? shiftWall(utcToZonedWall(item.startAt, tz), delta, tz);
          patch.startAt = newStart;
          reverse.startAt = item.startAt;
          if (item.endAt) {
            patch.endAt = opts.endAt ?? shiftWall(utcToZonedWall(item.endAt, tz), delta, tz);
            reverse.endAt = item.endAt;
          }
        }
        if (Object.keys(patch).length === 0) return false;
        const result = await submitItemMutation({
          workspaceId, collection: 'tasks', type: 'task', op: 'update', id: item.id,
          baseVersion: item.version, baseItem: item, patch,
        });
        const after = result.item;
        setUndoReschedule({
          run: async () => {
            await submitItemMutation({
              workspaceId, collection: 'tasks', type: 'task', op: 'update', id: after.id,
              baseVersion: after.version, baseItem: after, patch: reverse,
            });
          },
        });
        setMessage(result.queued ? `Moved “${entry.title}” — pending sync.` : `Moved “${entry.title}” to ${target}.`);
      } else if (entry.type === 'event') {
        const item = await api.getItem(workspaceId, 'events', entry.itemId);
        const origin = entryLocalStart(entry, tz);
        const target = opts.targetDate ?? origin;
        const delta = dayDelta(origin, target);
        if (entry.recurring) {
          const prevRec = recurrenceOf(item);
          const prevOverrides = (prevRec.overrides && typeof prevRec.overrides === 'object'
            ? (prevRec.overrides as Record<string, unknown>)
            : {}) as Record<string, unknown>;
          const override: Record<string, unknown> = { title: entry.title };
          if (entry.allDay) {
            override.startDate = addDaysISO(entry.startDate ?? entry.occurrence, delta);
            override.endDate = entry.endDate ? addDaysISO(entry.endDate, delta) : override.startDate;
          } else if (entry.startAt) {
            override.startAt = opts.startAt ?? shiftWall(utcToZonedWall(entry.startAt, tz), delta, tz);
            if (entry.endAt) override.endAt = opts.endAt ?? shiftWall(utcToZonedWall(entry.endAt, tz), delta, tz);
          }
          const updated = await api.patchItem(workspaceId, 'events', item.id, {
            data: { ...item.data, recurrence: { ...prevRec, overrides: { ...prevOverrides, [entry.occurrence]: override } } },
            version: item.version,
          });
          const hadOverride = entry.occurrence in prevOverrides;
          setUndoReschedule({
            run: async () => {
              const current = await api.getItem(workspaceId, 'events', updated.id);
              const recNow = recurrenceOf(current);
              const ovNow = (recNow.overrides && typeof recNow.overrides === 'object'
                ? (recNow.overrides as Record<string, unknown>)
                : {}) as Record<string, unknown>;
              const restored = { ...ovNow };
              if (hadOverride) restored[entry.occurrence] = prevOverrides[entry.occurrence];
              else delete restored[entry.occurrence];
              await api.patchItem(workspaceId, 'events', current.id, {
                data: { ...current.data, recurrence: { ...recNow, overrides: restored } },
                version: current.version,
              });
            },
          });
          setMessage(`Moved this occurrence of “${entry.title}”.`);
        } else if (entry.allDay || item.startDate) {
          const newStart = addDaysISO(item.startDate ?? entry.startDate ?? entry.occurrence, delta);
          const oldEndDate = typeof item.data.endDate === 'string' ? item.data.endDate : entry.endDate;
          const newEnd = oldEndDate ? addDaysISO(oldEndDate, delta) : undefined;
          const patchData: Record<string, unknown> = { ...item.data };
          if (newEnd) patchData.endDate = newEnd;
          const updated = await api.patchItem(workspaceId, 'events', item.id, {
            startDate: newStart,
            data: patchData,
            version: item.version,
          });
          setUndoReschedule({
            run: async () => {
              const origData = { ...item.data };
              await api.patchItem(workspaceId, 'events', updated.id, {
                startDate: item.startDate ?? entry.startDate ?? entry.occurrence,
                data: origData,
                version: updated.version,
              });
            },
          });
          setMessage(`Moved “${entry.title}” to ${target}.`);
        } else if (item.startAt) {
          const newStart = opts.startAt ?? shiftWall(utcToZonedWall(item.startAt, tz), delta, tz);
          const newEnd = item.endAt ? (opts.endAt ?? shiftWall(utcToZonedWall(item.endAt, tz), delta, tz)) : null;
          const updated = await api.patchItem(workspaceId, 'events', item.id, {
            startAt: newStart,
            endAt: newEnd,
            version: item.version,
          });
          setUndoReschedule({
            run: async () => {
              await api.patchItem(workspaceId, 'events', updated.id, {
                startAt: item.startAt,
                endAt: item.endAt,
                version: updated.version,
              });
            },
          });
          setMessage(`Moved “${entry.title}”.`);
        } else {
          return false;
        }
      } else {
        return false;
      }
      invalidateCalendar();
      return true;
    } catch (e) {
      setMessage(errorMessage(e));
      return false;
    }
  };

  const onEventDrop = (arg: EventDropArg) => {
    const entry = arg.event.extendedProps.entry as CalendarEntry | undefined;
    if (!entry || !arg.event.start) {
      arg.revert();
      return;
    }
    const targetDate = utcToZonedWall(arg.event.start.toISOString(), tz).slice(0, 10);
    const isTimed = Boolean(entry.startAt);
    void rescheduleEntry(entry, {
      targetDate,
      startAt: isTimed && arg.event.start ? arg.event.start.toISOString() : undefined,
      endAt: isTimed && arg.event.end ? arg.event.end.toISOString() : undefined,
    }).then((ok) => {
      if (!ok) arg.revert();
    });
  };

  const onEventClick = (arg: EventClickArg) => {
    const entry = arg.event.extendedProps.entry as CalendarEntry | undefined;
    if (entry) {
      selectEntry(entry);
      setRescheduleDate(entryLocalStart(entry, tz));
    }
  };

  const onDateClick = (arg: DateClickArg) => {
    setDayDate(arg.dateStr.slice(0, 10));
    setDayTaskTitle('');
  };

  const submitForm = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    saveMut.mutate();
  };

  const toggleAllDay = (next: boolean) => {
    setForm((prev) => ({
      ...prev,
      allDay: next,
      startValue: next ? prev.startValue.slice(0, 10) : `${prev.startValue.slice(0, 10)}T09:00`,
      endValue: next ? prev.endValue.slice(0, 10) : `${prev.endValue.slice(0, 10)}T10:00`,
    }));
  };

  const toggleType = (type: string, visible: boolean) => {
    setHiddenTypes((prev) => {
      const next = visible ? prev.filter((t) => t !== type) : [...prev, type];
      return Array.from(new Set(next));
    });
  };

  const submitDayTask = async (e: FormEvent) => {
    e.preventDefault();
    const title = dayTaskTitle.trim();
    if (!workspaceId || !dayDate || !title) return;
    try {
      const result = await submitItemMutation({
        workspaceId, collection: 'tasks', type: 'task', op: 'create',
        patch: { title, status: 'todo', dueDate: dayDate },
      });
      setDayTaskTitle('');
      setMessage(result.queued ? `Task “${title}” saved on this device — pending sync.` : `Task “${title}” added on ${dayDate}.`);
      invalidateCalendar();
    } catch (err) {
      setMessage(errorMessage(err));
    }
  };

  if (!workspaceId && !calendarQuery.isLoading) return <NoWorkspaceState />;

  const dialogTitle =
    formMode === 'create' ? 'New event' : formMode === 'edit-occurrence' ? 'Edit this occurrence only' : 'Edit event series';

  const dayEntries = dayDate ? entries.filter((e) => entryCoversDate(e, tz, dayDate)) : [];
  const holidayNotes = holidayNotesForRange(range.from, range.to);

  return (
    <div>
      <PageHeader
        title="Calendar"
        actions={
          <button type="button" className={btnPrimary} onClick={() => openCreate(`${today}T09:00`, false)}>
            New event
          </button>
        }
      />
      <Toast
        message={message}
        onDismiss={() => { setMessage(null); setUndoReschedule(null); }}
        onUndo={undoReschedule ? () => {
          void undoReschedule.run().then(() => {
            setUndoReschedule(null);
            setMessage('Moved back.');
            invalidateCalendar();
          }).catch((e: unknown) => setMessage(errorMessage(e)));
        } : undefined}
      />
      <Toolbar ariaLabel="Calendar filters">
        <div className="flex rounded-md border border-zinc-300 dark:border-zinc-700" role="group" aria-label="Calendar view">
          <button type="button" aria-pressed={view === 'timeGridDay'} className={`px-3 py-2 text-sm ${view === 'timeGridDay' ? 'bg-amber-700 text-white' : ''}`} onClick={() => changeView('timeGridDay')}>
            Day
          </button>
          <button type="button" aria-pressed={view === 'timeGridWeek'} className={`px-3 py-2 text-sm ${view === 'timeGridWeek' ? 'bg-amber-700 text-white' : ''}`} onClick={() => changeView('timeGridWeek')}>
            Week
          </button>
          <button type="button" aria-pressed={view === 'dayGridMonth'} className={`px-3 py-2 text-sm ${view === 'dayGridMonth' ? 'bg-amber-700 text-white' : ''}`} onClick={() => changeView('dayGridMonth')}>
            Month
          </button>
        </div>
        <button
          type="button"
          className={`${btnGhost} md:hidden`}
          aria-expanded={typesOpen}
          aria-controls="calendar-type-filters"
          onClick={() => setTypesOpen((open) => !open)}
        >
          Types
        </button>
        <ToolbarField label="Project" htmlFor="calendar-project-filter">
          <select id="calendar-project-filter" className={inputCls} value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
            <option value="">All projects</option>
            <option value="__none__">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </ToolbarField>
      </Toolbar>

      {showTypeFilters ? (
        <fieldset id="calendar-type-filters" className="mb-4">
          <legend className="sr-only">Show calendar types</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {CALENDAR_TYPES.map(({ type, label, icon: Icon }) => (
              <label key={type} className="flex items-center gap-1.5 text-sm text-zinc-700 dark:text-zinc-300">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-amber-700"
                  checked={!hiddenTypes.includes(type)}
                  onChange={(e) => toggleType(type, e.target.checked)}
                  aria-label={`Show ${label}`}
                />
                <Icon className="h-4 w-4 shrink-0" aria-hidden />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {showTypeFilters && !hiddenTypes.includes('holiday') ? (
        <div className="mb-4 space-y-1 text-xs text-zinc-500 dark:text-zinc-400" aria-label="Holiday data sources">
          {holidayNotes.map((n) => (
            <p key={n.year}>
              {n.proclamation ? (
                <>
                  {n.year} Philippine holidays:{' '}
                  <a href={n.url} target="_blank" rel="noopener noreferrer" className="font-medium text-amber-700 underline dark:text-amber-400">
                    {n.proclamation}
                  </a>
                  {n.note ? ` ${n.note}` : ''}
                </>
              ) : (
                <>{n.note}</>
              )}
            </p>
          ))}
        </div>
      ) : null}

      {calendarQuery.isLoading ? (
        <LoadingState label="Loading calendar" />
      ) : calendarQuery.isError ? (
        <ErrorState message={errorMessage(calendarQuery.error)} onRetry={() => void calendarQuery.refetch()} />
      ) : (
        <>
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events -- day cells are also keyboard reachable via the agenda list below */}
          <div
            ref={calendarWrapRef}
            className={`${cardCls} akashi-calendar flex min-h-0 flex-col overflow-hidden p-2 sm:p-3 lg:h-[calc(100dvh-260px)]`}
            onClick={(e) => {
              const target = e.target as HTMLElement;
              if (target.closest('a, button')) return;
              const cell = target.closest('[data-date]');
              const date = cell?.getAttribute('data-date');
              if (date) setDayDate(date.slice(0, 10));
            }}
          >
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be keyboard-focusable */}
            <div className="min-h-0 flex-1 overflow-y-auto" tabIndex={0} role="region" aria-label="Calendar, scrollable">
              <FullCalendar
                key={view}
                ref={calendarRef}
                plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
                initialView={view}
                initialDate={today}
                timeZone={tz}
                headerToolbar={{ left: 'prev,next today', center: 'title', right: '' }}
                height="auto"
                events={fcEvents}
                dayMaxEvents={view === 'dayGridMonth' ? 3 : false}
                moreLinkClick={(arg) => {
                  setDayDate(utcToZonedWall(arg.date.toISOString(), tz).slice(0, 10));
                  setDayTaskTitle('');
                  // A truthy non-view return stops FullCalendar's built-in popover.
                  return true as unknown as 'popover';
                }}
                datesSet={handleDatesSet}
                eventClick={onEventClick}
                eventDrop={onEventDrop}
                editable
                dateClick={onDateClick}
                selectable={false}
                nowIndicator
                locale={locale}
                slotMinTime="07:00:00"
                scrollTime="07:00:00"
                dayCellClassNames={(arg) => (holidayDates.has(utcToZonedWall(arg.date.toISOString(), tz).slice(0, 10)) ? 'akashi-holiday-day' : '')}
                eventContent={(arg) => {
                  const entry = arg.event.extendedProps.entry as CalendarEntry | undefined;
                  if (!entry) return arg.event.title;
                  const Icon = TYPE_ICON.get(entry.type) ?? CalendarIcon;
                  return (
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="sr-only">{`${TYPE_LABEL.get(entry.type) ?? entry.type}: `}</span>
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      {arg.timeText ? <span className="shrink-0 font-semibold">{arg.timeText}</span> : null}
                      <span className="truncate">{arg.event.title}</span>
                    </span>
                  );
                }}
              />
            </div>
          </div>

          {dayDate ? (
            <section aria-label={`Day details for ${dayDate}`} className={`${cardCls} mt-4 p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{formatDate(dayDate, 'UTC', locale)}</h2>
                <button type="button" className={btnGhost} onClick={() => setDayDate(null)} aria-label="Close day details">
                  Close day
                </button>
              </div>
              {dayEntries.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Nothing scheduled on this day.</p>
              ) : (
                <ul className={`${listCls} mt-2 divide-y divide-zinc-200 dark:divide-zinc-800`}>
                  {dayEntries.map((e) => {
                    const Icon = TYPE_ICON.get(e.type) ?? CalendarIcon;
                    return (
                      <li key={`${e.itemId}:${e.occurrence}`}>
                        <button
                          type="button"
                          className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left md:min-h-9"
                          onClick={() => { selectEntry(e); }}
                        >
                          <Icon className="h-4 w-4 shrink-0" aria-hidden />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium">{e.title}</span>
                          <span className={`${badgeCls} shrink-0`}>{TYPE_LABEL.get(e.type) ?? e.type}</span>
                          {e.projectName ? <span className={`${badgeCls} hidden shrink-0 sm:inline-flex`}>{e.projectName}</span> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <form onSubmit={submitDayTask} className="flex flex-wrap items-end gap-2">
                  <div>
                    <label htmlFor="day-task-title" className={labelCls}>Add a task on {dayDate}</label>
                    <input
                      id="day-task-title"
                      className={inputCls}
                      value={dayTaskTitle}
                      onChange={(e) => setDayTaskTitle(e.target.value)}
                      placeholder="Task title"
                    />
                  </div>
                  <button type="submit" className={btnPrimary} disabled={!dayTaskTitle.trim()}>
                    Add task
                  </button>
                </form>
                <button type="button" className={btnGhost} onClick={() => openCreate(dayDate, true)}>
                  Add event on {dayDate}
                </button>
              </div>
            </section>
          ) : null}

          {selected ? (
            <section aria-label="Selected calendar entry" className={`${cardCls} mt-4 p-4`}>
              <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">{selected.title}</h2>
              <div className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-500">
                <span className={badgeCls}>
                  {TYPE_LABEL.get(selected.type) ?? selected.type}
                  {selected.holidayKind ? ` · ${selected.holidayKind}` : ''}
                </span>
                <span className={badgeCls}>
                  {selected.allDay
                    ? `${formatDate(selected.startDate ?? selected.occurrence, 'UTC', locale)}${selected.endDate && selected.endDate !== selected.startDate ? ` – ${formatDate(selected.endDate, 'UTC', locale)}` : ''}`
                    : `${formatDateTime(selected.startAt, tz, locale)}${selected.endAt ? ` – ${formatDateTime(selected.endAt, tz, locale)}` : ''}`}
                </span>
                {selected.recurring ? <span className={badgeCls}>Recurring · occurrence {selected.occurrence}</span> : null}
                {selected.status && selected.type !== 'holiday' ? <span className={badgeCls}>{selected.status.replace(/_/g, ' ')}</span> : null}
                {selected.projectName ? <span className={badgeCls}>{selected.projectName}</span> : null}
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                {selected.type === 'event' ? (
                  <>
                    <button type="button" className={btnGhost} onClick={() => void openEdit(selected, 'edit-series')}>
                      Edit series
                    </button>
                    {selected.recurring ? (
                      <>
                        <button type="button" className={btnGhost} onClick={() => void openEdit(selected, 'edit-occurrence')}>
                          Edit this occurrence only
                        </button>
                        <button type="button" className={btnGhost} disabled={skipMut.isPending} onClick={() => skipMut.mutate(selected)}>
                          Skip this occurrence
                        </button>
                      </>
                    ) : null}
                  </>
                ) : null}
                {selected.type !== 'holiday' ? (
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={() => navigate(routeForItem(selected.type, selected.itemId, selected.parentId))}
                  >
                    Open {TYPE_LABEL.get(selected.type)?.toLowerCase() ?? 'item'}
                  </button>
                ) : null}
                {selected.type === 'task' || selected.type === 'event' ? (
                  <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      if (rescheduleDate) void rescheduleEntry(selected, { targetDate: rescheduleDate });
                    }}
                  >
                    <div>
                      <label htmlFor="reschedule-date" className={labelCls}>Move to date</label>
                      <input
                        id="reschedule-date"
                        type="date"
                        className={inputCls}
                        value={rescheduleDate}
                        onChange={(e) => setRescheduleDate(e.target.value)}
                      />
                    </div>
                    <button type="submit" className={btnGhost} disabled={!rescheduleDate || rescheduleDate === entryLocalStart(selected, tz)}>
                      Reschedule
                    </button>
                  </form>
                ) : null}
              </div>
            </section>
          ) : null}

          <section aria-label="Agenda list" className="mt-4">
            <h2 className={`${sectionHeadingCls} mb-2`}>
              Agenda <span className="font-normal text-zinc-500 dark:text-zinc-400">({range.from} to {range.to})</span>
            </h2>
            {entries.length === 0 ? (
              <EmptyState title="Nothing scheduled in this range" message="Use New event to add one." />
            ) : (
              <ul className={`${listCls} divide-y divide-zinc-200 dark:divide-zinc-800`}>
                {entries.map((e) => {
                  const Icon = TYPE_ICON.get(e.type) ?? CalendarIcon;
                  return (
                    <li key={`${e.itemId}:${e.occurrence}`}>
                      <button
                        type="button"
                        className={`flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left md:min-h-9 ${selected?.itemId === e.itemId && selected?.occurrence === e.occurrence ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`}
                        onClick={() => { selectEntry(e); }}
                        aria-pressed={selected?.itemId === e.itemId && selected?.occurrence === e.occurrence}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900 dark:text-zinc-50">{e.title}</span>
                        <span className="hidden shrink-0 text-xs text-zinc-500 sm:block dark:text-zinc-400">
                          {e.allDay
                            ? formatDate(e.startDate ?? e.occurrence, 'UTC', locale)
                            : formatDateTime(e.startAt, tz, locale)}
                        </span>
                        <span className={`${badgeCls} shrink-0`}>{TYPE_LABEL.get(e.type) ?? e.type}</span>
                        {e.projectName ? <span className={`${badgeCls} hidden shrink-0 sm:inline-flex`}>{e.projectName}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      <Dialog open={Boolean(formMode)} title={dialogTitle} onClose={() => { setFormMode(null); setEditingItem(null); }}>
        <form onSubmit={submitForm} className="space-y-3">
          {formMode === 'edit-occurrence' && (
            <p className="rounded-md bg-zinc-100 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
              Only the occurrence on {selected?.occurrence} will change. The series keeps its original timing.
            </p>
          )}
          <div>
            <label htmlFor="cal-title" className={labelCls}>Title</label>
            <input id="cal-title" data-autofocus required className={inputCls} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
          </div>
          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input type="checkbox" className="h-5 w-5 accent-amber-700" checked={form.allDay} onChange={(e) => toggleAllDay(e.target.checked)} />
            All day
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="cal-start" className={labelCls}>{form.allDay ? 'Start date' : 'Starts'}</label>
              <input
                id="cal-start"
                type={form.allDay ? 'date' : 'datetime-local'}
                required
                className={inputCls}
                value={form.allDay ? form.startValue.slice(0, 10) : form.startValue}
                onChange={(e) => setForm((f) => ({ ...f, startValue: e.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="cal-end" className={labelCls}>{form.allDay ? 'End date' : 'Ends'}</label>
              <input
                id="cal-end"
                type={form.allDay ? 'date' : 'datetime-local'}
                required
                className={inputCls}
                value={form.allDay ? form.endValue.slice(0, 10) : form.endValue}
                onChange={(e) => setForm((f) => ({ ...f, endValue: e.target.value }))}
              />
            </div>
          </div>
          {formMode !== 'edit-occurrence' ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="cal-freq" className={labelCls}>Repeat</label>
                <select id="cal-freq" className={inputCls} value={form.freq} onChange={(e) => setForm((f) => ({ ...f, freq: e.target.value }))}>
                  <option value="none">Does not repeat</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              <div>
                <label htmlFor="cal-interval" className={labelCls}>Every</label>
                <input
                  id="cal-interval"
                  type="number"
                  min={1}
                  className={inputCls}
                  value={form.interval}
                  disabled={form.freq === 'none'}
                  onChange={(e) => setForm((f) => ({ ...f, interval: Math.max(1, Number(e.target.value) || 1) }))}
                />
              </div>
            </div>
          ) : null}
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Times are in {tz}.</p>
          {formError ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">{formError}</p>
          ) : null}
          <div className="flex gap-2">
            <button type="submit" className={btnPrimary} disabled={saveMut.isPending}>
              {saveMut.isPending ? 'Saving…' : formMode === 'create' ? 'Create event' : 'Save changes'}
            </button>
            <button type="button" className={btnGhost} onClick={() => { setFormMode(null); setEditingItem(null); }}>
              Cancel
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin, { type DateClickArg } from '@fullcalendar/interaction';
import type { DatesSetArg, EventClickArg, EventInput } from '@fullcalendar/core';
import { api } from '../api/client';
import { useCalendar } from '../api/hooks';
import type { CalendarEntry, Item } from '../api/types';
import { Dialog } from '../components/Dialog';
import { EmptyState, ErrorState, LoadingState, NoWorkspaceState, PageHeader } from '../components/States';
import { badgeCls, btnGhost, btnPrimary, cardCls, inputCls, labelCls } from '../components/ui';
import { addDaysISO, rangeDayCount } from '../lib/dates';
import { errorMessage, formatDate, formatDateTime, todayInTz } from '../lib/format';
import { utcToZonedWall, zonedWallToUtc } from '../lib/dates';
import { useWorkspace } from '../workspace/WorkspaceContext';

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

export default function CalendarScreen() {
  const { workspaceId, workspace } = useWorkspace();
  const tz = workspace?.timezone ?? 'Asia/Manila';
  const today = todayInTz(tz);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const calendarRef = useRef<FullCalendar>(null);
  const calendarWrapRef = useRef<HTMLDivElement>(null);
  const [initialView] = useState<ViewName>(() => (isSmallScreen() ? 'timeGridDay' : 'timeGridWeek'));
  const [view, setView] = useState<ViewName>(initialView);

  // FullCalendar renders decorative icon spans with role="img" and no
  // label; hide them from assistive tech (the buttons keep their names).
  useEffect(() => {
    calendarWrapRef.current?.querySelectorAll('.fc-icon').forEach((el) => {
      el.setAttribute('aria-hidden', 'true');
      el.removeAttribute('role');
    });
  });
  const [range, setRange] = useState(() => {
    const monday = addDaysISO(today, -7);
    return { from: monday, to: addDaysISO(today, 21) };
  });
  const [selected, setSelected] = useState<CalendarEntry | null>(null);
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

  const calendarQuery = useCalendar(workspaceId, range.from, range.to);
  const entries = useMemo(() => calendarQuery.data ?? [], [calendarQuery.data]);

  const fcEvents = useMemo<EventInput[]>(
    () =>
      entries.map((e) => ({
        id: `${e.itemId}:${e.occurrence}`,
        title: e.title,
        start: e.allDay ? (e.startDate ?? e.occurrence) : (e.startAt ?? e.startDate ?? e.occurrence),
        end: e.allDay ? (e.endDate ? addDaysISO(e.endDate, 1) : undefined) : (e.endAt ?? undefined),
        allDay: e.allDay,
        extendedProps: { entry: e },
        className: e.type === 'task' ? 'akashi-task-event' : undefined,
      })),
    [entries],
  );

  const invalidateCalendar = () => {
    if (workspaceId) {
      void qc.invalidateQueries({ queryKey: ['calendar', workspaceId] });
      void qc.invalidateQueries({ queryKey: ['items', workspaceId, 'events'] });
      void qc.invalidateQueries({ queryKey: ['items', workspaceId, 'tasks'] });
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
          freq: mode === 'edit-occurrence' ? rec.freq : rec.freq,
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
      setSelected(null);
      setMessage('This occurrence was skipped. Other occurrences are unchanged.');
      invalidateCalendar();
    },
    onError: (e) => setMessage(errorMessage(e)),
  });

  const onEventClick = (arg: EventClickArg) => {
    const entry = arg.event.extendedProps.entry as CalendarEntry | undefined;
    if (entry) setSelected(entry);
  };

  const onDateClick = (arg: DateClickArg) => {
    openCreate(arg.dateStr, arg.allDay);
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

  if (!workspaceId && !calendarQuery.isLoading) return <NoWorkspaceState />;

  const dialogTitle =
    formMode === 'create' ? 'New event' : formMode === 'edit-occurrence' ? 'Edit this occurrence only' : 'Edit event series';

  return (
    <div>
      <PageHeader
        title="Calendar"
        description={`Events and task due dates in ${tz}. Click a day to create an event; recurring events can be edited once or for the whole series.`}
        actions={
          <>
            <div className="flex rounded-md border border-zinc-300 dark:border-zinc-700" role="group" aria-label="Calendar view">
              <button type="button" aria-pressed={view === 'timeGridDay'} className={`px-3 py-2 text-sm ${view === 'timeGridDay' ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : ''}`} onClick={() => changeView('timeGridDay')}>
                Day
              </button>
              <button type="button" aria-pressed={view === 'timeGridWeek'} className={`px-3 py-2 text-sm ${view === 'timeGridWeek' ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : ''}`} onClick={() => changeView('timeGridWeek')}>
                Week
              </button>
              <button type="button" aria-pressed={view === 'dayGridMonth'} className={`px-3 py-2 text-sm ${view === 'dayGridMonth' ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : ''}`} onClick={() => changeView('dayGridMonth')}>
                Month
              </button>
            </div>
            <button type="button" className={btnPrimary} onClick={() => openCreate(`${today}T09:00`, false)}>
              New event
            </button>
          </>
        }
      />
      {message ? (
        <p role="status" className="mb-4 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
          {message}
        </p>
      ) : null}

      {calendarQuery.isLoading ? (
        <LoadingState label="Loading calendar" />
      ) : calendarQuery.isError ? (
        <ErrorState message={errorMessage(calendarQuery.error)} onRetry={() => void calendarQuery.refetch()} />
      ) : (
        <>
          <div ref={calendarWrapRef} className={`${cardCls} overflow-hidden p-2 sm:p-3`}>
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
              datesSet={handleDatesSet}
              eventClick={onEventClick}
              dateClick={onDateClick}
              selectable={false}
              nowIndicator
              locale={undefined}
            />
          </div>

          {selected ? (
            <section aria-label="Selected calendar entry" className={`${cardCls} mt-4 p-4`}>
              <h2 className="font-semibold text-zinc-950 dark:text-zinc-50">{selected.title}</h2>
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-zinc-500">
                <span className={badgeCls}>{selected.type === 'task' ? 'Task due date' : 'Event'}</span>
                <span className={badgeCls}>
                  {selected.allDay
                    ? `${formatDate(selected.startDate ?? selected.occurrence, 'UTC')}${selected.endDate && selected.endDate !== selected.startDate ? ` – ${formatDate(selected.endDate, 'UTC')}` : ''}`
                    : `${formatDateTime(selected.startAt, tz)}${selected.endAt ? ` – ${formatDateTime(selected.endAt, tz)}` : ''}`}
                </span>
                {selected.recurring ? <span className={badgeCls}>Recurring · occurrence {selected.occurrence}</span> : null}
                {selected.status ? <span className={badgeCls}>{selected.status.replace(/_/g, ' ')}</span> : null}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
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
                ) : (
                  <button type="button" className={btnGhost} onClick={() => navigate(`/tasks?open=${encodeURIComponent(selected.itemId)}`)}>
                    Open task
                  </button>
                )}
              </div>
            </section>
          ) : null}

          <section aria-label="Agenda list" className="mt-5">
            <h2 className="mb-2 font-semibold text-zinc-900 dark:text-zinc-50">
              Agenda <span className="text-sm font-normal text-zinc-500 dark:text-zinc-400">({range.from} to {range.to})</span>
            </h2>
            {entries.length === 0 ? (
              <EmptyState title="Nothing scheduled in this range" message="Events and tasks with due dates will appear here and on the calendar. Click a day or use New event to add one." />
            ) : (
              <ul className="space-y-2">
                {entries.map((e) => (
                  <li key={`${e.itemId}:${e.occurrence}`}>
                    <button
                      type="button"
                      className={`${cardCls} flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left ${selected?.itemId === e.itemId && selected?.occurrence === e.occurrence ? 'ring-2 ring-amber-600 dark:ring-amber-500' : ''}`}
                      onClick={() => setSelected(e)}
                      aria-pressed={selected?.itemId === e.itemId && selected?.occurrence === e.occurrence}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-zinc-900 dark:text-zinc-50">{e.title}</span>
                        <span className="text-xs text-zinc-500 dark:text-zinc-400">
                          {e.allDay
                            ? formatDate(e.startDate ?? e.occurrence, 'UTC')
                            : formatDateTime(e.startAt, tz)}
                          {e.recurring ? ` · repeats (${e.occurrence})` : ''}
                        </span>
                      </span>
                      <span className={badgeCls}>{e.type === 'task' ? 'Task' : 'Event'}</span>
                    </button>
                  </li>
                ))}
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
            <input type="checkbox" className="h-4 w-4 accent-amber-700" checked={form.allDay} onChange={(e) => toggleAllDay(e.target.checked)} />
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

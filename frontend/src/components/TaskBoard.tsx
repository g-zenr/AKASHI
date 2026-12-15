import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check, GripVertical, MoreHorizontal, Plus } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Item } from '../api/types';
import { isDone, todayInTz } from '../lib/format';
import {
  TASK_COLUMNS,
  computeMove,
  subtaskProgress,
  taskColumn,
  tasksInColumn,
  type BoardMove,
  type TaskStatus,
} from '../lib/taskBoard';
import { priorityLabel } from './ItemList';
import { badgeCls, btnGhost, inputCls } from './ui';

export interface TaskBoardProps {
  tasks: Item[];
  projects: { id: string; name: string }[];
  timezone: string;
  blockedIds: Set<string>;
  visibleStatuses?: TaskStatus[];
  fixedProjectId?: string;
  onOpen: (item: Item) => void;
  onRequestMove: (item: Item, move: BoardMove) => void;
  onAdd: (title: string, status: TaskStatus) => void;
  onToggleComplete: (item: Item) => void;
  onSetProject: (item: Item, projectId: string | null) => void;
}

const ALL_STATUSES: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'];
const COLUMN_LABEL: Record<TaskStatus, string> = {
  backlog: 'Backlog',
  todo: 'To do',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  cancelled: 'Cancelled',
};

function CardMeta({ item, props, projectName }: { item: Item; props: TaskBoardProps; projectName: string | null }) {
  const overdue = Boolean(item.dueDate && item.dueDate < todayInTz(props.timezone) && !isDone(item.status) && !item.completedAt);
  const pl = priorityLabel(item.priority);
  const subs = subtaskProgress(props.tasks, item.id);
  const blocked = props.blockedIds.has(item.id);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
      {blocked ? <span className="font-semibold text-red-600 dark:text-red-400">Blocked</span> : null}
      {pl ? (
        <span className={`${badgeCls} max-w-full`}>
          <span className="min-w-0 truncate">{pl} priority</span>
        </span>
      ) : null}
      {item.dueDate ? (
        <span className={overdue ? 'font-semibold text-red-600 dark:text-red-400' : undefined}>
          Due {item.dueDate}
          {overdue ? ' (overdue)' : ''}
        </span>
      ) : null}
      {projectName ? (
        <span className={`${badgeCls} max-w-full`} title={projectName}>
          <span className="min-w-0 truncate">{projectName}</span>
        </span>
      ) : null}
      {subs.total > 0 ? <span>{subs.done}/{subs.total} subtasks done</span> : null}
      {item.tags.slice(0, 3).map((t) => (
        <span key={t} className={`${badgeCls} max-w-full`} title={`#${t}`}>
          <span className="min-w-0 truncate">#{t}</span>
        </span>
      ))}
    </div>
  );
}

function SortableCard({ item, props }: { item: Item; props: TaskBoardProps }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const column = taskColumn(item.status);
  const label = COLUMN_LABEL[column];
  const projectName = item.projectId ? (props.projects.find((p) => p.id === item.projectId)?.name ?? null) : null;
  const done = isDone(item.status) || Boolean(item.completedAt);
  const taskTitle = item.title || 'task';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `card-menu-${item.id}`;

  const closeMenu = (focusButton = false) => {
    setMenuOpen(false);
    if (focusButton) menuButtonRef.current?.focus();
  };

  const focusMenuItem = (index: number) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
    const target = index < 0 ? items[items.length - 1] : items[Math.min(index, items.length - 1)];
    target?.focus();
  };

  const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu(true);
      return;
    }
    if (e.key === 'Tab') {
      setMenuOpen(false);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLElement);
    let next = 0;
    if (e.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % items.length;
    else if (e.key === 'ArrowUp') next = idx < 0 ? items.length - 1 : (idx - 1 + items.length) % items.length;
    else if (e.key === 'End') next = items.length - 1;
    items[next]?.focus();
  };

  const chooseStatus = (target: TaskStatus) => {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
    if (target === column) return;
    const move = computeMove(props.tasks, item.id, target, tasksInColumn(props.tasks.filter((t) => t.id !== item.id), target).length);
    if (move) props.onRequestMove(item, move);
  };

  const chooseProject = (projectId: string | null) => {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
    if (projectId === (item.projectId ?? null)) return;
    props.onSetProject(item, projectId);
  };

  const onCardKey = (e: KeyboardEvent) => {
    if (!e.altKey) return;
    const dirs: Record<string, 'left' | 'right' | 'up' | 'down'> = {
      ArrowRight: 'right',
      ArrowLeft: 'left',
      ArrowUp: 'up',
      ArrowDown: 'down',
    };
    const dir = dirs[e.key];
    if (!dir) return;
    e.preventDefault();
    if (dir === 'left' || dir === 'right') {
      const order = ALL_STATUSES.filter((s) => s !== 'cancelled');
      const idx = order.indexOf(column === 'cancelled' ? 'todo' : column);
      const nextIdx = Math.min(order.length - 1, Math.max(0, idx + (dir === 'right' ? 1 : -1)));
      const target = order[nextIdx];
      if (target === column) return;
      const columnTasks = tasksInColumn(props.tasks.filter((t) => t.id !== item.id), target);
      const move = computeMove(props.tasks, item.id, target, columnTasks.length);
      if (move) props.onRequestMove(item, move);
    } else {
      const columnTasks = tasksInColumn(props.tasks, column);
      const idx = columnTasks.findIndex((t) => t.id === item.id);
      const targetIndex = dir === 'up' ? idx - 1 : idx + 1;
      const move = computeMove(props.tasks, item.id, column, targetIndex);
      if (move) props.onRequestMove(item, move);
    }
  };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded-lg border border-zinc-300 bg-white px-2 py-2 dark:border-zinc-700 dark:bg-zinc-900 ${isDragging ? 'opacity-50' : ''}`}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Drag ${item.title || 'task'} to move`}
          className="mt-0.5 shrink-0 cursor-grab touch-none rounded p-1 text-zinc-400 hover:text-zinc-700 active:cursor-grabbing dark:hover:text-zinc-200"
        >
          <GripVertical className="h-4 w-4" aria-hidden />
        </button>
        <input
          type="checkbox"
          className="mt-1 h-5 w-5 shrink-0 accent-amber-700"
          checked={done}
          onChange={() => props.onToggleComplete(item)}
          aria-label={`${done ? 'Reopen' : 'Complete'} ${item.title || 'task'}`}
        />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            className={`line-clamp-3 w-full break-words text-left text-sm leading-snug font-medium ${done ? 'text-zinc-500 line-through dark:text-zinc-400' : 'text-zinc-900 dark:text-zinc-50'}`}
            aria-label={`${item.title || 'Untitled task'}. ${label}. Press Alt plus arrow keys to move.`}
            onClick={() => props.onOpen(item)}
            onKeyDown={onCardKey}
          >
            {item.title || '(untitled)'}
          </button>
        </div>
      </div>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <CardMeta item={item} props={props} projectName={projectName} />
        </div>
        <button
          ref={menuButtonRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          aria-label={`More actions for ${taskTitle}`}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
          onClick={() => setMenuOpen((open) => !open)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!menuOpen) {
                setMenuOpen(true);
                window.setTimeout(() => focusMenuItem(e.key === 'ArrowUp' ? -1 : 0), 0);
              } else {
                focusMenuItem(e.key === 'ArrowUp' ? -1 : 0);
              }
            }
          }}
        >
          <MoreHorizontal className="h-5 w-5" aria-hidden />
        </button>
      </div>
      {menuOpen ? (
        <div
          id={menuId}
          ref={menuRef}
          role="menu"
          tabIndex={-1}
          aria-label={`More actions for ${taskTitle}`}
          className="mt-2 rounded-md border border-zinc-200 bg-zinc-50 p-2 dark:border-zinc-700 dark:bg-zinc-800/60"
          onKeyDown={onMenuKeyDown}
        >
          <div role="group" aria-labelledby={`${menuId}-move-label`}>
            <p id={`${menuId}-move-label`} className="px-1 pb-1 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
              Move to
            </p>
            <div className="flex flex-wrap gap-1">
              {ALL_STATUSES.map((s) => {
                const checked = s === column;
                return (
                  <button
                    key={s}
                    type="button"
                    role="menuitemradio"
                    aria-checked={checked}
                    aria-label={`Move ${taskTitle} to ${COLUMN_LABEL[s]}`}
                    className={`inline-flex min-h-11 items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium md:min-h-9 ${
                      checked
                        ? 'border-amber-700 bg-amber-700 text-white dark:border-amber-600 dark:bg-amber-700'
                        : 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                    onClick={() => chooseStatus(s)}
                  >
                    {checked ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
                    {COLUMN_LABEL[s]}
                  </button>
                );
              })}
            </div>
          </div>
          {!props.fixedProjectId ? (
            <div role="group" aria-labelledby={`${menuId}-project-label`} className="mt-2 border-t border-zinc-200 pt-2 dark:border-zinc-700">
              <p id={`${menuId}-project-label`} className="px-1 pb-1 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                Project
              </p>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={!item.projectId}
                  aria-label={`Set project for ${taskTitle} to No project`}
                  className={`inline-flex min-h-11 items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium md:min-h-9 ${
                    !item.projectId
                      ? 'border-amber-700 bg-amber-700 text-white dark:border-amber-600 dark:bg-amber-700'
                      : 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                  onClick={() => chooseProject(null)}
                >
                  {!item.projectId ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
                  No project
                </button>
                {props.projects.map((p) => {
                  const checked = item.projectId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={checked}
                      aria-label={`Set project for ${taskTitle} to ${p.name}`}
                      className={`inline-flex min-h-11 items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium md:min-h-9 ${
                        checked
                          ? 'border-amber-700 bg-amber-700 text-white dark:border-amber-600 dark:bg-amber-700'
                          : 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                      onClick={() => chooseProject(p.id)}
                    >
                      {checked ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
                      <span className="max-w-[10rem] truncate">{p.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Column({
  status,
  props,
  mobileActive,
}: {
  status: TaskStatus;
  props: TaskBoardProps;
  mobileActive: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `column-${status}` });
  const items = useMemo(() => tasksInColumn(props.tasks, status), [props.tasks, status]);
  const [title, setTitle] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    props.onAdd(t, status);
    setTitle('');
  };
  return (
    <section
      ref={setNodeRef}
      aria-label={`${COLUMN_LABEL[status]} column`}
      className={`${mobileActive ? 'flex' : 'hidden'} min-w-[85vw] flex-col rounded-lg border border-zinc-200 p-2 sm:min-w-[300px] md:flex md:min-w-[240px] md:flex-[1_0_240px] dark:border-zinc-800 ${isOver ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`}
    >
      <h2 className="mb-2 truncate text-[13px] font-semibold text-zinc-800 dark:text-zinc-100">
        {COLUMN_LABEL[status]} <span className="font-normal text-zinc-500 dark:text-zinc-400">({items.length})</span>
      </h2>
      <form onSubmit={submit} className="mb-2 flex gap-1">
        <label htmlFor={`add-${status}`} className="sr-only">New task in {COLUMN_LABEL[status]}</label>
        <input
          id={`add-${status}`}
          className={`${inputCls} min-h-9 min-w-0 flex-1 py-1 text-sm`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add a task…"
        />
        <button type="submit" className={`${btnGhost} shrink-0 px-2 py-1 text-xs`} disabled={!title.trim()} aria-label={`Add task to ${COLUMN_LABEL[status]}`}>
          <Plus className="h-4 w-4" aria-hidden /> Add
        </button>
      </form>
      <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 md:max-h-none" aria-label={`${COLUMN_LABEL[status]} tasks`}>
          {items.map((item) => (
            <SortableCard key={item.id} item={item} props={props} />
          ))}
          {items.length === 0 ? <li className="px-1 py-2 text-sm text-zinc-500 dark:text-zinc-400">No tasks here.</li> : null}
        </ul>
      </SortableContext>
    </section>
  );
}

export default function TaskBoard(props: TaskBoardProps) {
  const visible = props.visibleStatuses ?? TASK_COLUMNS.map((c) => c.status);
  const [showCancelled, setShowCancelled] = useState(false);
  const [mobileStatus, setMobileStatus] = useState<TaskStatus>(() => (visible.includes('todo') ? 'todo' : visible[0] ?? 'todo'));
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const columns: TaskStatus[] = [...visible, ...(showCancelled && !visible.includes('cancelled') ? ['cancelled' as TaskStatus] : [])];
  const cancelledCount = useMemo(() => props.tasks.filter((t) => taskColumn(t.status) === 'cancelled').length, [props.tasks]);
  const activeItem = activeId ? props.tasks.find((t) => t.id === activeId) ?? null : null;

  const onDragEnd = (event: DragEndEvent) => {
    const active = String(event.active.id);
    setActiveId(null);
    const overId = event.over ? String(event.over.id) : null;
    if (!overId || overId === active) return;
    const item = props.tasks.find((t) => t.id === active);
    if (!item) return;
    let targetStatus: TaskStatus;
    let targetIndex: number;
    if (overId.startsWith('column-')) {
      targetStatus = overId.slice('column-'.length) as TaskStatus;
      targetIndex = tasksInColumn(props.tasks.filter((t) => t.id !== active), targetStatus).length;
    } else {
      const overItem = props.tasks.find((t) => t.id === overId);
      if (!overItem) return;
      targetStatus = taskColumn(overItem.status);
      const columnExcluding = tasksInColumn(props.tasks.filter((t) => t.id !== active), targetStatus);
      const overIndex = columnExcluding.findIndex((t) => t.id === overId);
      const activeColumn = taskColumn(item.status);
      const activeIndex = tasksInColumn(props.tasks, activeColumn).findIndex((t) => t.id === active);
      targetIndex = activeColumn === targetStatus && activeIndex < overIndex ? overIndex + 1 : overIndex;
    }
    const move = computeMove(props.tasks, active, targetStatus, targetIndex);
    if (move) props.onRequestMove(item, move);
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 md:hidden">
          <label htmlFor="board-mobile-column" className="shrink-0 whitespace-nowrap text-sm text-zinc-600 dark:text-zinc-300">Column</label>
          <select
            id="board-mobile-column"
            className={`${inputCls} w-auto`}
            value={mobileStatus}
            onChange={(e) => setMobileStatus(e.target.value as TaskStatus)}
          >
            {columns.map((s) => (
              <option key={s} value={s}>{COLUMN_LABEL[s]}</option>
            ))}
          </select>
        </div>
        {!visible.includes('cancelled') ? (
          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              className="h-5 w-5 accent-amber-700"
              checked={showCancelled}
              onChange={(e) => setShowCancelled(e.target.checked)}
            />
            Show cancelled ({cancelledCount})
          </label>
        ) : null}
      </div>

      <DndContext
        sensors={sensors}
        onDragStart={(e) => setActiveId(String(e.active.id))}
        onDragCancel={() => setActiveId(null)}
        onDragEnd={onDragEnd}
      >
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be keyboard-focusable */}
        <div role="region" aria-label="Task board columns, scrollable" tabIndex={0} className="flex gap-3 overflow-x-auto pb-2 md:h-[calc(100dvh-320px)] md:min-h-[320px]">
          {columns.map((status) => (
            <Column key={status} status={status} props={props} mobileActive={mobileStatus === status} />
          ))}
        </div>
        <DragOverlay>
          {activeItem ? (
            <div className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
              {activeItem.title || '(untitled)'}
              {props.blockedIds.has(activeItem.id) ? <span className="ml-2 text-xs font-semibold text-red-600 dark:text-red-400">Blocked</span> : null}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

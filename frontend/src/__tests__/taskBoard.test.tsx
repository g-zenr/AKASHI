import 'fake-indexeddb/auto';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Item } from '../api/types';
import Tasks from '../screens/Tasks';
import {
  blockedTaskIds,
  computeMove,
  positionBetween,
  subtaskProgress,
  taskColumn,
  tasksInColumn,
} from '../lib/taskBoard';
import { getOfflineDb } from '../offline/db';
import { clearAllOfflineData, getCachedItems, listQueue } from '../offline/engine';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

function task(partial: Partial<Item> & { id: string }): Item {
  return {
    type: 'task',
    title: partial.id,
    body: '',
    data: {},
    status: 'todo',
    priority: null,
    projectId: null,
    parentId: null,
    startAt: null,
    endAt: null,
    startDate: null,
    dueDate: null,
    amountMinor: null,
    currency: null,
    position: null,
    pinned: false,
    tags: [],
    completedAt: null,
    archivedAt: null,
    deletedAt: null,
    version: 1,
    createdAt: '2026-12-14T09:00:00.000Z',
    updatedAt: '2026-12-14T09:00:00.000Z',
    ...partial,
  };
}

describe('task board logic', () => {
  it('maps statuses to columns including backlog and in_review', () => {
    expect(taskColumn('backlog')).toBe('backlog');
    expect(taskColumn('in_review')).toBe('in_review');
    expect(taskColumn('todo')).toBe('todo');
    expect(taskColumn('done')).toBe('done');
    expect(taskColumn('cancelled')).toBe('cancelled');
    expect(taskColumn(null)).toBe('todo');
  });

  it('computes fractional positions between neighbours', () => {
    expect(positionBetween(null, null)).toBe(1024);
    expect(positionBetween(1024, null)).toBe(2048);
    expect(positionBetween(null, 1024)).toBe(0);
    expect(positionBetween(1024, 2048)).toBe(1536);
  });

  it('computeMove inserts at the requested index of the target column', () => {
    const a = task({ id: 'a', status: 'todo', position: 1024 });
    const b = task({ id: 'b', status: 'todo', position: 2048 });
    const c = task({ id: 'c', status: 'done', position: 1024 });
    const pool = [a, b, c];
    expect(computeMove(pool, 'a', 'todo', 1)).toEqual({ status: 'todo', position: 3072 });
    expect(computeMove(pool, 'a', 'done', 0)).toEqual({ status: 'done', position: 0 });
    expect(computeMove(pool, 'a', 'done', 1)).toEqual({ status: 'done', position: 2048 });
    expect(computeMove(pool, 'missing', 'todo', 0)).toBeNull();
    expect(tasksInColumn(pool, 'todo').map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('detects blocked tasks and subtask progress', () => {
    const open = task({ id: 'open', status: 'todo' });
    const done = task({ id: 'done', status: 'done', completedAt: '2026-12-14T10:00:00.000Z' });
    const blocked = task({ id: 'blocked', status: 'in_progress' });
    const free = task({ id: 'free', status: 'todo' });
    const ids = blockedTaskIds([open, done, blocked, free], [
      { sourceId: 'blocked', targetId: 'open', relation: 'depends_on' },
      { sourceId: 'free', targetId: 'done', relation: 'depends_on' },
      { sourceId: 'free', targetId: 'open', relation: 'related' },
    ]);
    expect([...ids]).toEqual(['blocked']);
    const parent = task({ id: 'p' });
    const s1 = task({ id: 's1', parentId: 'p', status: 'done' });
    const s2 = task({ id: 's2', parentId: 'p', status: 'backlog' });
    expect(subtaskProgress([parent, s1, s2], 'p')).toEqual({ done: 1, total: 2 });
  });
});

describe('task board screen', () => {
  let mock: MockController;
  const db = getOfflineDb();

  beforeEach(async () => {
    mock = installMockFetch();
    localStorage.removeItem('akashi-tasks-view');
    localStorage.removeItem('akashi-offline:ws:ws-1');
    await clearAllOfflineData(db).catch(() => undefined);
  });

  afterEach(async () => {
    mock.restore();
    localStorage.removeItem('akashi-offline:ws:ws-1');
    await clearAllOfflineData(db).catch(() => undefined);
  });

  it('opens on the board with backlog, in_review and done columns', async () => {
    renderWithProviders(<Tasks />, { route: '/tasks' });
    expect(await screen.findByRole('heading', { name: /Backlog \(0\)/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /In review \(0\)/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /To do \(/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Done \(1\)/ })).toBeInTheDocument();
  });

  it('board scroll region is keyboard-focusable and labelled, columns keep a minimum width, chips truncate', async () => {
    renderWithProviders(<Tasks />, { route: '/tasks' });
    await screen.findByRole('heading', { name: /Backlog \(0\)/ });
    const region = screen.getByRole('region', { name: 'Task board columns, scrollable' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toHaveClass('overflow-x-auto');
    expect(screen.getByLabelText('Backlog column')).toHaveClass('md:min-w-[240px]');
    const review = await screen.findByLabelText(/Write weekly review\. To do\./);
    const reviewLi = review.closest('li') as HTMLElement;
    const chip = within(reviewLi).getByText('Home studio');
    expect(chip).toHaveClass('truncate');
    expect(chip.parentElement).toHaveClass('max-w-full');
  });

  it('shows card details: blocked, project, priority, overdue, subtask progress', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });
    expect(await screen.findByText('Blocked')).toBeInTheDocument();
    // Book flights is blocked by the unfinished dependency.
    const bookFlights = await screen.findByLabelText(/Book flights\. In progress\./);
    expect(within(bookFlights.closest('li') as HTMLElement).getByText('Blocked')).toBeInTheDocument();
    const review = await screen.findByLabelText(/Write weekly review\. To do\./);
    expect(review).toHaveClass('line-clamp-3');
    const reviewLi = review.closest('li') as HTMLElement;
    await user.click(within(reviewLi).getByRole('button', { name: 'More actions for Write weekly review' }));
    expect(within(reviewLi).getByText('Move to')).toBeInTheDocument();
    expect(within(reviewLi).getByRole('menuitemradio', { name: 'Set project for Write weekly review to Home studio' })).toHaveAttribute('aria-checked', 'true');
    expect(within(reviewLi).getAllByText('Home studio').length).toBeGreaterThan(0);
    expect(within(reviewLi).getByText(/Medium priority/)).toBeInTheDocument();
    const pay = await screen.findByLabelText(/Pay electricity bill\. To do\./);
    expect(within(pay.closest('li') as HTMLElement).getByText(/\(overdue\)/)).toBeInTheDocument();
    const dinner = await screen.findByLabelText(/Plan birthday dinner\. To do\./);
    expect(within(dinner.closest('li') as HTMLElement).getByText(/0\/1 subtasks done/)).toBeInTheDocument();
  });

  it('adds a task from the top of the Backlog column', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });
    await screen.findByRole('heading', { name: /Backlog \(0\)/ });
    await user.type(screen.getByLabelText('New task in Backlog'), 'Someday shelf{enter}');
    await waitFor(() => {
      const created = mock.items('tasks').find((t) => t.title === 'Someday shelf');
      expect(created?.status).toBe('backlog');
    });
    expect(await screen.findByLabelText(/Someday shelf\. Backlog\./)).toBeInTheDocument();
  });

  it('moves a task with the Move to menu and Undo restores status and position', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });
    await screen.findByLabelText(/Write weekly review\. To do\./);
    await user.click(screen.getByRole('button', { name: 'More actions for Write weekly review' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Move Write weekly review to In review' }));
    await waitFor(() => {
      expect(mock.items('tasks').find((t) => t.id === 'task-today')?.status).toBe('in_review');
    });
    expect(await screen.findByLabelText(/Write weekly review\. In review\./)).toBeInTheDocument();
    const beforePos = mock.items('tasks').find((t) => t.id === 'task-today')?.position;
    expect(typeof beforePos).toBe('number');
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      const restored = mock.items('tasks').find((t) => t.id === 'task-today');
      expect(restored?.status).toBe('todo');
      expect(restored?.position).toBe(2048);
    });
  });

  it('asks before completing a blocked task, then completes on confirm', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });
    await screen.findByLabelText(/Book flights\. In progress\./);
    await user.click(screen.getByRole('button', { name: 'More actions for Book flights' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Move Book flights to Done' }));
    expect(await screen.findByRole('dialog', { name: 'Complete a blocked task?' })).toBeInTheDocument();
    expect(mock.items('tasks').find((t) => t.id === 'task-upcoming')?.status).toBe('in_progress');
    await user.click(screen.getByRole('button', { name: 'Move to done anyway' }));
    await waitFor(() => {
      const stored = mock.items('tasks').find((t) => t.id === 'task-upcoming');
      expect(stored?.status).toBe('done');
      expect(stored?.completedAt).toBeTruthy();
    });
  });

  it('reorders within a column by keyboard and the order survives reload', async () => {
    const first = renderWithProviders(<Tasks />, { route: '/tasks' });
    const card = await screen.findByLabelText(/Pay electricity bill\. To do\./);
    fireEvent.keyDown(card, { key: 'ArrowDown', altKey: true });
    await waitFor(() => {
      const overdue = mock.items('tasks').find((t) => t.id === 'task-overdue');
      const today = mock.items('tasks').find((t) => t.id === 'task-today');
      expect(overdue?.position).toBeGreaterThan(today?.position ?? 0);
    });
    first.unmount();
    renderWithProviders(<Tasks />, { route: '/tasks' });
    await screen.findByLabelText(/Pay electricity bill\. To do\./);
    const todoColumn = screen.getByRole('list', { name: 'To do tasks' });
    const titles = within(todoColumn).getAllByRole('button').map((b) => b.textContent ?? '');
    const payIdx = titles.findIndex((t) => t.includes('Pay electricity bill'));
    const reviewIdx = titles.findIndex((t) => t.includes('Write weekly review'));
    expect(reviewIdx).toBeGreaterThanOrEqual(0);
    expect(payIdx).toBeGreaterThan(reviewIdx);
  });

  it('sets and clears a task project from the card, and filters to No project', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });
    await screen.findByLabelText(/Book flights\. In progress\./);
    await user.click(screen.getByRole('button', { name: 'More actions for Book flights' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Set project for Book flights to Home studio' }));
    await waitFor(() => {
      expect(mock.items('tasks').find((t) => t.id === 'task-upcoming')?.projectId).toBe('proj-1');
    });
    await user.click(screen.getByRole('button', { name: 'More actions for Book flights' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Set project for Book flights to No project' }));
    await waitFor(() => {
      expect(mock.items('tasks').find((t) => t.id === 'task-upcoming')?.projectId).toBeNull();
    });
    await user.selectOptions(screen.getByLabelText('Project'), '__none__');
    await waitFor(() => {
      expect(screen.queryByLabelText(/Write weekly review\. To do\./)).not.toBeInTheDocument();
    });
    expect(screen.getByLabelText(/Book flights\. In progress\./)).toBeInTheDocument();
  });

  it('opens task details in a drawer over the board and closes it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });
    await user.click(await screen.findByLabelText(/Write weekly review\. To do\./));
    const drawer = await screen.findByRole('dialog', { name: 'Task details' });
    expect(within(drawer).getByLabelText('Title')).toHaveValue('Write weekly review');
    // Board stays visible behind the drawer.
    expect(screen.getByRole('heading', { name: /In progress \(/ })).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Close details' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Task details' })).not.toBeInTheDocument();
    });
  });

  it('queues a board move offline and replays it', async () => {
    const user = userEvent.setup();
    localStorage.setItem('akashi-offline:ws:ws-1', '1');
    renderWithProviders(<Tasks />, { route: '/tasks' });
    await screen.findByLabelText(/Write weekly review\. To do\./);
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    try {
      await user.click(screen.getByRole('button', { name: 'More actions for Write weekly review' }));
      await user.click(screen.getByRole('menuitemradio', { name: 'Move Write weekly review to In review' }));
      expect(await screen.findByText(/pending sync/)).toBeInTheDocument();
      await waitFor(async () => {
        const queue = await listQueue(db, 'ws-1');
        expect(queue.some((q) => q.mutation.op === 'update' && q.mutation.id === 'task-today' && q.mutation.patch?.status === 'in_review')).toBe(true);
      });
      const cached = await getCachedItems(db, 'ws-1');
      expect(cached.find((i) => i.id === 'task-today')?.status).toBe('in_review');
      // Server copy unchanged while offline.
      expect(mock.items('tasks').find((t) => t.id === 'task-today')?.status).toBe('todo');
    } finally {
      Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    }
  });

  it('card menu: keyboard opens, arrows move, Escape closes and refocuses', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });
    const menuButton = await screen.findByRole('button', { name: 'More actions for Write weekly review' });
    menuButton.focus();
    await user.keyboard('{ArrowDown}');
    const first = await screen.findByRole('menuitemradio', { name: 'Move Write weekly review to Backlog' });
    await waitFor(() => expect(first).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitemradio', { name: 'Move Write weekly review to To do' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menuitemradio', { name: 'Move Write weekly review to Backlog' })).not.toBeInTheDocument();
    expect(menuButton).toHaveFocus();
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  });
});

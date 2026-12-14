import 'fake-indexeddb/auto';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Item } from '../api/types';
import { clearOfflineDataAndSettings } from '../auth/AuthContext';
import { getOfflineDb } from '../offline/db';
import {
  applyPatchToItem,
  cacheItems,
  clearAllOfflineData,
  enqueueMutation,
  getCachedItems,
  getStatusCounts,
  listConflicts,
  listQueue,
} from '../offline/engine';
import { OfflineProvider } from '../offline/OfflineContext';
import OfflineSettings from '../screens/OfflineSettings';
import Projects from '../screens/Projects';
import Tasks from '../screens/Tasks';
import Today from '../screens/Today';
import { AppShell } from '../shell/AppShell';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

const WS = 'ws-1';

function seedItem(partial: Partial<Item> & { id: string; type: string; title: string }): Item {
  return {
    body: '',
    data: {},
    status: partial.type === 'task' ? 'todo' : 'active',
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

function setOnline(value: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', { value, configurable: true });
}

describe('offline UI', () => {
  let mock: MockController;
  const db = getOfflineDb();

  beforeEach(async () => {
    mock = installMockFetch();
    setOnline(true);
    await clearAllOfflineData(db);
  });

  afterEach(async () => {
    mock.restore();
    setOnline(true);
    await clearAllOfflineData(db);
  });

  it('reads, creates and edits tasks offline after reload, acknowledging only after the IndexedDB commit', async () => {
    const user = userEvent.setup();
    localStorage.setItem(`akashi-offline:ws:${WS}`, '1');
    setOnline(false);
    const cached = seedItem({ id: 'cached-task-1', type: 'task', title: 'Cached offline task', status: 'todo' });
    await cacheItems(db, WS, [cached]);

    renderWithProviders(<Tasks />, { route: '/tasks' });
    expect(await screen.findByText('Cached offline task')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.type(screen.getByLabelText('Title'), 'Offline-created task');
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(await screen.findByText(/saved on this device — pending sync/)).toBeInTheDocument();
    expect((await screen.findAllByText(/Offline-created task/)).length).toBeGreaterThan(0);
    // The acknowledgement followed a durable commit: the queue and cache hold it now.
    const counts = await getStatusCounts(db, WS);
    expect(counts.pending).toBeGreaterThan(0);
    expect((await getCachedItems(db, WS)).some((i) => i.title === 'Offline-created task')).toBe(true);

    // Board view does not auto-open the drawer on create; open the card.
    await user.click(await screen.findByLabelText(/Offline-created task\. To do\./));
    const titleInput = screen.getByLabelText('Title');
    await user.clear(titleInput);
    await user.type(titleInput, 'Offline-edited task');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/pending sync/)).toBeInTheDocument();
    await waitFor(
      async () => {
        expect((await getCachedItems(db, WS)).some((i) => i.title === 'Offline-edited task')).toBe(true);
      },
      { timeout: 5000 },
    );
    await waitFor(() =>
      expect(screen.getAllByText(/Offline-edited task/).length).toBeGreaterThan(0),
    );
  });

  it('shows a queued completion after reload instead of the stale server copy', async () => {
    localStorage.setItem(`akashi-offline:ws:${WS}`, '1');
    setOnline(true);
    const base = seedItem({ id: 'task-today', type: 'task', title: 'Write weekly review', status: 'todo', version: 1 });
    const local = { ...base, status: 'done', completedAt: '2026-12-14T10:00:00.000Z', version: 2 };
    await enqueueMutation(db, {
      workspaceId: WS,
      mutation: { mutationId: 'mut-complete-after-reload', op: 'complete', type: 'task', id: base.id, baseVersion: 1 },
      baseItem: base,
      localItem: local,
    });

    renderWithProviders(<Tasks />, { route: '/tasks' });

    const checkbox = await screen.findByRole('checkbox', { name: /Reopen Write weekly review/ });
    expect(checkbox).toBeChecked();
  });

  it('queues a completion from Today when offline opt-in is on', async () => {
    const user = userEvent.setup();
    localStorage.setItem(`akashi-offline:ws:${WS}`, '1');
    setOnline(false);
    const task = seedItem({ id: 'task-today', type: 'task', title: 'Write weekly review', status: 'todo', projectId: 'proj-1', version: 1 });
    await cacheItems(db, WS, [task]);

    renderWithProviders(<Today />, { route: '/today' });
    const todayBox = await screen.findByRole('checkbox', { name: /Complete Write weekly review/ });
    await user.click(todayBox);

    await waitFor(async () => {
      const queue = await listQueue(db, WS);
      expect(queue.some((q) => q.mutation.op === 'complete' && q.mutation.id === 'task-today' && q.status === 'pending')).toBe(true);
    }, { timeout: 5000 });
    // Queued, not sent directly: the (mock) server still has the task open.
    expect(mock.items('tasks').find((t) => t.id === 'task-today')?.status).toBe('todo');
    expect((await getCachedItems(db, WS)).find((i) => i.id === 'task-today')?.status).toBe('done');
  });

  it('queues a completion from Projects when offline opt-in is on', async () => {
    const user = userEvent.setup();
    localStorage.setItem(`akashi-offline:ws:${WS}`, '1');
    setOnline(false);
    const task = seedItem({ id: 'task-today', type: 'task', title: 'Write weekly review', status: 'todo', projectId: 'proj-1', version: 1 });
    await cacheItems(db, WS, [task]);

    renderWithProviders(<Projects />, { route: '/projects' });
    await user.click(await screen.findByRole('button', { name: 'Home studio' }));
    const projectBox = await screen.findByRole('checkbox', { name: /Complete Write weekly review/ });
    await user.click(projectBox);

    await waitFor(async () => {
      const queue = await listQueue(db, WS);
      expect(queue.some((q) => q.mutation.op === 'complete' && q.mutation.id === 'task-today' && q.status === 'pending')).toBe(true);
      expect((await getCachedItems(db, WS)).find((i) => i.id === 'task-today')?.status).toBe('done');
    }, { timeout: 5000 });
    expect(mock.items('tasks').find((t) => t.id === 'task-today')?.status).toBe('todo');
  });

  it('shows both conflict versions on /settings/offline and applies the server choice', async () => {
    const user = userEvent.setup();
    localStorage.setItem(`akashi-offline:ws:${WS}`, '1');
    const base = seedItem({ id: 'note-conflict-1', type: 'note', title: 'Shared note', body: 'Base text.', version: 1 });
    const local = applyPatchToItem(base, { body: 'Local edit.' });
    const serverItem = { ...base, body: 'Server edit.', version: 2 };
    await cacheItems(db, WS, [local]);
    await db.conflicts.put({
      key: `${WS}:${base.id}:mut-conflict`,
      workspaceId: WS,
      id: base.id,
      mutationId: 'mut-conflict',
      op: 'update',
      type: 'note',
      baseItem: base,
      localItem: local,
      serverItem,
      patch: { body: 'Local edit.' },
      createdAt: '2026-12-14T10:00:00.000Z',
    });

    renderWithProviders(
      <OfflineProvider>
        <OfflineSettings />
      </OfflineProvider>,
      { route: '/settings/offline' },
    );

    expect(await screen.findByText(/Local edit/)).toBeInTheDocument();
    expect(screen.getByText(/Server edit/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use server version' }));

    await waitFor(async () => {
      expect(await listConflicts(db, WS)).toEqual([]);
    });
    expect((await getCachedItems(db, WS))[0]?.body).toBe('Server edit.');
  });

  it('warns before sign-out when unsynced edits would be lost, and cleanup clears the cache', async () => {
    const user = userEvent.setup();
    localStorage.setItem(`akashi-offline:ws:${WS}`, '1');
    const task = seedItem({ id: 'task-unsynced', type: 'task', title: 'Unsynced task' });
    await enqueueMutation(db, {
      workspaceId: WS,
      mutation: {
        mutationId: 'mut-unsynced',
        op: 'update',
        type: 'task',
        id: task.id,
        baseVersion: 1,
        patch: { title: 'Unsynced task edit' },
      },
      baseItem: task,
      localItem: applyPatchToItem(task, { title: 'Unsynced task edit' }),
    });

    renderWithProviders(
      <OfflineProvider>
        <AppShell />
      </OfflineProvider>,
      { route: '/tasks' },
    );

    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/unsynced or conflicted change.*will be lost/)).toBeInTheDocument();

    await clearOfflineDataAndSettings();
    expect(await getStatusCounts(db, WS)).toEqual({ pending: 0, failed: 0, conflicts: 0 });
    expect(await getCachedItems(db, WS)).toEqual([]);
  });
});

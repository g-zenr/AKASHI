import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Tasks from '../screens/Tasks';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

describe('tasks', () => {
  let mock: MockController;

  beforeEach(() => {
    mock = installMockFetch();
  });

  afterEach(() => {
    mock.restore();
  });

  it('completes a task through the complete endpoint', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });

    const checkbox = await screen.findByRole('checkbox', { name: /Complete Write weekly review/ });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);

    // The card moves to the Done column, so its DOM node is replaced.
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /Reopen Write weekly review/ })).toBeChecked(),
    );
    expect(mock.calls.some((c) => c.method === 'POST' && c.path.endsWith('/tasks/task-today/complete'))).toBe(true);
    const stored = mock.items('tasks').find((t) => t.id === 'task-today');
    expect(stored?.status).toBe('done');
    expect(stored?.completedAt).toBeTruthy();
  });

  it('moves a board card with Alt+ArrowRight keyboard interaction', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Tasks />, { route: '/tasks' });

    await user.click(await screen.findByRole('button', { name: /^Board$/ }));
    const card = await screen.findByLabelText(/Write weekly review\. To do\./);
    fireEvent.keyDown(card, { key: 'ArrowRight', altKey: true });

    await waitFor(() => {
      expect(mock.items('tasks').find((t) => t.id === 'task-today')?.status).toBe('in_progress');
    });
    expect(mock.calls.some((c) => c.method === 'PATCH' && c.path.endsWith('/tasks/task-today'))).toBe(true);
  });
});

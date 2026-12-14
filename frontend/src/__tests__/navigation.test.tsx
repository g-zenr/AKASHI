import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { AppShell } from '../shell/AppShell';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

function ShellRoutes() {
  return (
    <AppShell>
      <Routes>
        <Route path="/today" element={<h1>Today page</h1>} />
        <Route path="/tasks" element={<h1>Tasks page</h1>} />
        <Route path="/notes" element={<h1>Notes page</h1>} />
        <Route path="/settings" element={<h1>Settings page</h1>} />
        <Route path="*" element={<h1>Today page</h1>} />
      </Routes>
    </AppShell>
  );
}

describe('app navigation', () => {
  let mock: MockController;

  beforeEach(() => {
    mock = installMockFetch();
  });

  afterEach(() => {
    mock.restore();
  });

  it('navigates from the sidebar, opens More, and runs the command palette', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ShellRoutes />, { route: '/today' });
    expect(await screen.findByRole('heading', { name: 'Today page' })).toBeInTheDocument();

    const sidebar = screen.getByRole('navigation', { name: 'Main navigation' });
    await user.click(within(sidebar).getByRole('link', { name: 'Tasks' }));
    expect(await screen.findByRole('heading', { name: 'Tasks page' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^More$/ }));
    const more = await screen.findByRole('dialog', { name: 'More' });
    await user.click(within(more).getByRole('link', { name: /Notes/ }));
    expect(await screen.findByRole('heading', { name: 'Notes page' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByLabelText('Command search');
    await user.type(input, 'Settings');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Settings page' })).toBeInTheDocument();
  });
});

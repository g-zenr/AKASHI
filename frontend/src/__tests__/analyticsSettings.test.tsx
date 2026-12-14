import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import Analytics from '../screens/Analytics';
import Settings from '../screens/Settings';
import { AppShell } from '../shell/AppShell';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

function stubObjectUrl() {
  const created: Blob[] = [];
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    created.push(blob);
    return 'blob:mock';
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn(() => undefined) as typeof URL.revokeObjectURL;
  return {
    created,
    restore() {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    },
  };
}

describe('analytics', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('shows documented metrics with exact table equivalents for 2026', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Analytics />, { route: '/analytics' });
    await screen.findByText('Tasks created');

    await user.type(screen.getByLabelText('From'), '2026-01-01');
    await user.type(screen.getByLabelText('To'), '2026-12-31');
    await user.click(screen.getByRole('button', { name: 'Apply range' }));

    expect(await screen.findByText('Completed ÷ created in range.')).toBeInTheDocument();
    const createdCard = screen.getByText('Tasks created').closest('div');
    expect(createdCard?.textContent).toContain('7');
    const completedCard = screen.getByText('Tasks completed').closest('div');
    expect(completedCard?.textContent).toContain('1');
    const rateCard = screen.getByText('Completion rate').closest('div');
    expect(rateCard?.textContent).toContain('14%');

    const table = screen.getByLabelText('Tasks per day table');
    expect(within(table).getByText('2026-12-14')).toBeInTheDocument();

    const expenses = screen.getByLabelText('Expenses by currency');
    expect(within(expenses).getByText('1,250.50 PHP')).toBeInTheDocument();
    expect(within(expenses).getByText('25.99 USD')).toBeInTheDocument();
    // The table scrolls horizontally at narrow widths, so the scrolling
    // element itself (not the card section) must be keyboard-focusable.
    const expensesScroll = screen.getByRole('region', { name: 'Expenses by currency, scrollable' });
    expect(expensesScroll).toHaveAttribute('tabindex', '0');
    expect(expenses).not.toHaveClass('overflow-x-auto');
    expect(expensesScroll).toHaveClass('overflow-x-auto');

    const chartImg = await screen.findByRole('img', { name: /Bar chart of tasks created/ });
    expect(chartImg).toBeInTheDocument();
    const chartScroll = screen.getByRole('region', { name: 'Tasks per day chart, scrollable' });
    expect(chartScroll).toHaveAttribute('tabindex', '0');
    expect(chartScroll).toHaveClass('overflow-x-auto');
    expect(chartImg).not.toHaveClass('overflow-x-auto');
  });

  it('shows an empty state and a null completion rate for an empty range', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Analytics />, { route: '/analytics' });
    await screen.findByText('Tasks created');

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2030-01-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2030-01-31' } });
    await user.click(screen.getByRole('button', { name: 'Apply range' }));

    expect(await screen.findByText('No activity in this range')).toBeInTheDocument();
    const rateCard = screen.getByText('Completion rate').closest('div');
    expect(rateCard?.textContent).toContain('—');
    expect(screen.getByText(/No tasks were created in this range/)).toBeInTheDocument();
  });

  it('rejects inverted and over-long ranges', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Analytics />, { route: '/analytics' });
    await screen.findByText('Tasks created');

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-01-01' } });
    await user.click(screen.getByRole('button', { name: 'Apply range' }));
    expect(await screen.findByText('The start date must be on or before the end date.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2020-01-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-31' } });
    await user.click(screen.getByRole('button', { name: 'Apply range' }));
    expect(await screen.findByText('Choose a range of at most 366 days.')).toBeInTheDocument();
  });
});

describe('settings export/import', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('exports the workspace as a zip download', async () => {
    const user = userEvent.setup();
    const urlStub = stubObjectUrl();
    try {
      renderWithProviders(<Settings />, { route: '/settings' });
      await user.click(await screen.findByRole('button', { name: 'Export workspace' }));
      expect(await screen.findByText(/Workspace exported/)).toBeInTheDocument();
      await waitFor(() => expect(urlStub.created.length).toBeGreaterThan(0));
      expect(urlStub.created[0].type).toBe('application/zip');
      expect(mock.calls.some((c) => c.method === 'POST' && c.path.endsWith('/exports'))).toBe(true);
    } finally {
      urlStub.restore();
    }
  });

  it('imports an export once and skips it the second time', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Settings />, { route: '/settings' });
    await screen.findByRole('button', { name: 'Export workspace' });

    const file = new File(['zip-bytes'], 'akashi-export.zip', { type: 'application/zip' });
    fireEvent.change(screen.getByLabelText('Import file (.zip)'), { target: { files: [file] } });
    expect(screen.getByRole('button', { name: 'Import workspace' })).not.toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Import workspace' }));
    const confirm = await screen.findByRole('dialog', { name: 'Import this export?' });
    await user.click(within(confirm).getByRole('button', { name: 'Import' }));
    expect(await screen.findByText(/Imported 3 items \(0 skipped\)/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Import file (.zip)'), { target: { files: [file] } });
    await user.click(screen.getByRole('button', { name: 'Import workspace' }));
    const confirm2 = await screen.findByRole('dialog', { name: 'Import this export?' });
    await user.click(within(confirm2).getByRole('button', { name: 'Import' }));
    expect(await screen.findByText(/Nothing new imported/)).toBeInTheDocument();
    expect(screen.getByText(/1 item already present and skipped/)).toBeInTheDocument();
  });
});

describe('navigation includes the domain screens', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('lists new screens in the sidebar and the mobile More menu', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <AppShell>
        <Routes>
          <Route path="*" element={<h1>Page</h1>} />
        </Routes>
      </AppShell>,
      { route: '/today' },
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main navigation' });
    for (const label of ['Calendar', 'Journal', 'Bookmarks', 'Documents', 'Graph', 'Decisions', 'Habits', 'Goals', 'Learning', 'Expenses', 'Analytics', 'Activity']) {
      expect(within(sidebar).getByRole('link', { name: label })).toBeInTheDocument();
    }

    await user.click(screen.getByRole('button', { name: /^More$/ }));
    const more = await screen.findByRole('dialog', { name: 'More' });
    expect(within(more).getByRole('link', { name: /Expenses/ })).toBeInTheDocument();
    expect(within(more).getByRole('link', { name: /Graph/ })).toBeInTheDocument();
  });
});

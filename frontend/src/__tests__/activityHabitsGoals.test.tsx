import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ActivityScreen from '../screens/ActivityScreen';
import Goals from '../screens/Goals';
import Habits from '../screens/Habits';
import { addDaysISO } from '../lib/dates';
import { todayInTz } from '../lib/format';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

describe('activity', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('lists changes and marks deleted targets instead of linking to them', async () => {
    renderWithProviders(<ActivityScreen />, { route: '/activity' });
    expect(await screen.findByText('Write weekly review')).toBeInTheDocument();
    expect(screen.getByText('(deleted item)')).toBeInTheDocument();
    expect(screen.getByText('Deleted target')).toBeInTheDocument();
    const openLinks = screen.getAllByRole('link', { name: 'Open' });
    expect(openLinks.length).toBeGreaterThan(0);
    expect(openLinks.some((l) => l.getAttribute('href')?.includes('note-gone'))).toBe(false);
  });

  it('filters by module and shows an empty state for an empty range', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ActivityScreen />, { route: '/activity' });
    await screen.findByText('Write weekly review');

    await user.selectOptions(screen.getByLabelText('Module'), 'project');
    expect(await screen.findByText('Home studio')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Write weekly review')).not.toBeInTheDocument());

    await user.type(screen.getByLabelText('From'), '2099-01-01');
    expect(await screen.findByText('No activity in this range')).toBeInTheDocument();
  });
});

describe('habits', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('shows the seeded streak and extends it by logging a missing day done', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Habits />, { route: '/habits' });
    await user.click(await screen.findByRole('button', { name: /Morning walk/ }));

    expect(await screen.findByText(/Current streak:/)).toBeInTheDocument();
    expect(screen.getByText(/Current streak:/).parentElement?.textContent).toContain('Current streak: 2 days');

    const twoDaysAgo = addDaysISO(todayInTz('Asia/Manila'), -2);
    const dayButton = screen.getByRole('button', { name: new RegExp(`${twoDaysAgo}, not logged`) });
    await user.click(dayButton);

    expect(await screen.findByText(new RegExp(`Marked done on ${twoDaysAgo}`))).toBeInTheDocument();
    await waitFor(() => {
      const streakLine = screen.getByText(/Current streak:/).parentElement;
      expect(streakLine?.textContent).toContain('3');
    });
  });

  it('explains that a skip neither breaks nor extends the streak', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Habits />, { route: '/habits' });
    await user.click(await screen.findByRole('button', { name: /Morning walk/ }));
    const today = todayInTz('Asia/Manila');
    const todayButton = await screen.findByRole('button', { name: new RegExp(`${today}, done`) });
    await user.click(todayButton);
    expect(
      await screen.findByText(/A skip neither breaks nor extends your streak/),
    ).toBeInTheDocument();
  });
});

describe('goals', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('calculates progress from milestones once they exist', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Goals />, { route: '/goals' });
    await user.click(await screen.findByRole('button', { name: /Run a 10k race/ }));

    expect(await screen.findByText(/1 of 2 milestones done · 50%/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Complete milestone Run the 10k race' }));
    expect(await screen.findByText(/2 of 2 milestones done · 100%/)).toBeInTheDocument();
    expect(mock.items('milestones').find((m) => m.id === 'ms-2')?.status).toBe('achieved');
  });

  it('adds a milestone and recalculates progress', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Goals />, { route: '/goals' });
    await user.click(await screen.findByRole('button', { name: /Run a 10k race/ }));
    await screen.findByText(/1 of 2 milestones done/);

    await user.type(screen.getByLabelText('New milestone'), 'Run a recovery week');
    await user.click(screen.getByRole('button', { name: 'Add milestone' }));

    expect(await screen.findByText(/Milestone “Run a recovery week” added/)).toBeInTheDocument();
    expect(await screen.findByText(/1 of 3 milestones done · 33%/)).toBeInTheDocument();
  });
});

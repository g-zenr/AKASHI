import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import CalendarScreen from '../screens/CalendarScreen';
import Graph from '../screens/Graph';
import { todayInTz } from '../lib/format';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

const originalMatchMedia = window.matchMedia;

function stubSmallScreen(small: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: small && query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

describe('graph', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => {
    mock.restore();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  it('uses the accessible list by default on small screens', async () => {
    stubSmallScreen(true);
    renderWithProviders(<Graph />, { route: '/graph' });
    expect(await screen.findByRole('button', { name: /^List$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('img', { name: /Knowledge graph with/ })).not.toBeInTheDocument();
    expect(await screen.findByLabelText('Graph items')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^Write weekly review/ })).toBeInTheDocument();
  });

  it('filters nodes by type', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Graph />, { route: '/graph' });
    await screen.findByRole('button', { name: /^Write weekly review/ });

    await user.selectOptions(screen.getByLabelText('Item type'), 'decision');
    expect(await screen.findByRole('button', { name: /^Choose hosting region/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Write weekly review/ })).not.toBeInTheDocument());
  });

  it('expands around a root item within the depth bound', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Graph />, { route: '/graph' });
    await screen.findByRole('button', { name: /^Home studio/ });

    await user.click(screen.getByRole('button', { name: 'Expand neighborhood around Home studio' }));
    await waitFor(() => expect(screen.getByLabelText('Root item')).toHaveValue('proj-1'));
    expect(screen.getByLabelText('Graph items').textContent).toContain('Selected: Home studio');
    expect(mock.calls.some((c) => c.path.endsWith('/graph') && (c.search ?? '').includes('root=proj-1') && (c.search ?? '').includes('depth=1'))).toBe(true);
  });

  it('creates a typed link that then appears in the list equivalent', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Graph />, { route: '/graph' });
    await screen.findByRole('button', { name: /^Home studio/ });

    await user.selectOptions(screen.getByLabelText('From'), 'note-1');
    await user.selectOptions(screen.getByLabelText('Link relation'), 'references');
    await user.selectOptions(screen.getByLabelText('To'), 'proj-1');
    await user.click(screen.getByRole('button', { name: 'Create link' }));

    expect(await screen.findByText(/Linked “Reading notes” → “Home studio” \(references\)/)).toBeInTheDocument();
    await waitFor(() => {
      expect(mock.calls.some((c) => c.method === 'POST' && c.path.endsWith('/links') && c.body?.relation === 'references')).toBe(true);
    });
  });
});

describe('calendar', () => {
  let mock: MockController;
  beforeEach(() => {
    localStorage.removeItem('akashi-calendar-view');
    mock = installMockFetch();
  });
  afterEach(() => {
    localStorage.removeItem('akashi-calendar-view');
    mock.restore();
  });
  afterEach(() => mock.restore());

  it('shows timed, all-day, recurring events and task due dates in the agenda', async () => {
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    expect(await screen.findByRole('button', { name: /Dentist appointment/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Public holiday/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Team standup/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Write weekly review/ })).toBeInTheDocument();
    expect(screen.getAllByText('Task').length).toBeGreaterThan(0);
  });

  it('switches between day, week, and month views', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Dentist appointment/ });
    await user.click(screen.getByRole('button', { name: 'Month' }));
    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Day' }));
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('creates a timed event converting workspace wall time to UTC', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Dentist appointment/ });

    await user.click(screen.getByRole('button', { name: 'New event' }));
    await screen.findByRole('dialog', { name: 'New event' });
    const today = todayInTz('Asia/Manila');
    await user.type(screen.getByLabelText('Title'), 'Dentist follow-up');
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: `${today}T09:00` } });
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: `${today}T10:00` } });
    await user.click(screen.getByRole('button', { name: 'Create event' }));

    expect(await screen.findByText('Event created.')).toBeInTheDocument();
    const stored = mock.items('events').find((e) => e.title === 'Dentist follow-up');
    expect(stored?.startAt).toBe(`${today}T01:00:00.000Z`);
    expect(stored?.endAt).toBe(`${today}T02:00:00.000Z`);
  });

  it('creates an all-day event by calendar date', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Dentist appointment/ });

    await user.click(screen.getByRole('button', { name: 'New event' }));
    await screen.findByRole('dialog', { name: 'New event' });
    const today = todayInTz('Asia/Manila');
    await user.type(screen.getByLabelText('Title'), 'All day thing');
    await user.click(screen.getByLabelText('All day'));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: today } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: today } });
    await user.click(screen.getByRole('button', { name: 'Create event' }));

    expect(await screen.findByText('Event created.')).toBeInTheDocument();
    const stored = mock.items('events').find((e) => e.title === 'All day thing');
    expect(stored?.startDate).toBe(today);
    expect(stored?.startAt).toBeNull();
  });

  it('edits a single recurring occurrence without touching the series', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await user.click((await screen.findAllByRole('button', { name: /Team standup/ }))[0]);

    await user.click(screen.getByRole('button', { name: 'Edit this occurrence only' }));
    expect(await screen.findByRole('dialog', { name: 'Edit this occurrence only' })).toBeInTheDocument();
    const titleInput = screen.getByLabelText('Title');
    await user.clear(titleInput);
    await user.type(titleInput, 'Team standup (special)');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/Only this occurrence was changed/)).toBeInTheDocument();
    const stored = mock.items('events').find((e) => e.id === 'event-recurring');
    expect(stored?.title).toBe('Team standup');
    const rec = stored?.data.recurrence as Record<string, unknown>;
    const overrides = rec.overrides as Record<string, Record<string, unknown>>;
    const keys = Object.keys(overrides ?? {});
    expect(keys).toHaveLength(1);
    expect(overrides[keys[0]].title).toBe('Team standup (special)');
  });

  it('rejects an event whose end is before its start', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Dentist appointment/ });

    await user.click(screen.getByRole('button', { name: 'New event' }));
    await screen.findByRole('dialog', { name: 'New event' });
    const today = todayInTz('Asia/Manila');
    await user.type(screen.getByLabelText('Title'), 'Backwards event');
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: `${today}T08:00` } });
    await user.click(screen.getByRole('button', { name: 'Create event' }));

    expect(await screen.findByText('End must be at or after the start.')).toBeInTheDocument();
    expect(mock.items('events').some((e) => e.title === 'Backwards event')).toBe(false);
  });
});

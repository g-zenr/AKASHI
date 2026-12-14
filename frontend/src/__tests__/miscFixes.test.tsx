import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { AppShell } from '../shell/AppShell';
import Goals from '../screens/Goals';
import Inbox from '../screens/Inbox';
import Notes from '../screens/Notes';
import Search from '../screens/Search';
import AnalyticsChart from '../screens/AnalyticsChart';
import { graphNodeLabel } from '../screens/GraphCanvas';
import { addDaysISO } from '../lib/dates';
import { easterSunday, holidaysInRange, holidayNotesForRange } from '../lib/holidays';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

describe('philippine holidays data', () => {
  it('has the proclaimed 2026 list including both Eid proclamations', () => {
    const list = holidaysInRange('2026-01-01', '2026-12-31');
    expect(list).toHaveLength(21);
    const byName = new Map(list.map((h) => [h.name, h]));
    expect(byName.get("New Year's Day")?.date).toBe('2026-01-01');
    expect(byName.get("Eid'l Fitr")).toMatchObject({ date: '2026-03-20', kind: 'Regular holiday', proclamation: 'Proclamation No. 1189' });
    expect(byName.get("Eid'l Adha")).toMatchObject({ date: '2026-05-27', kind: 'Regular holiday', proclamation: 'Proclamation No. 1264' });
    expect(byName.get('National Heroes Day')?.date).toBe('2026-08-31');
    expect(byName.get('Chinese New Year')?.kind).toBe('Special non-working day');
    for (const h of list) {
      expect(h.url).toMatch(/^https:\/\//);
      expect(h.proclamation).toMatch(/^Proclamation No\. \d+$/);
    }
  });

  it('has the proclaimed 2027 list and no guessed Eid dates', () => {
    const list = holidaysInRange('2027-01-01', '2027-12-31');
    expect(list).toHaveLength(19);
    expect(list.some((h) => h.name.includes('Eid'))).toBe(false);
    const notes = holidayNotesForRange('2027-01-01', '2027-12-31');
    expect(notes[0].proclamation).toBe('Proclamation No. 1427');
    expect(notes[0].note).toMatch(/not been proclaimed/);
  });

  it('proclaimed Holy Week dates match Easter-derived dates', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    for (const year of [2026, 2027]) {
      const easter = easterSunday(year);
      const byName = new Map(holidaysInRange(`${year}-01-01`, `${year}-12-31`).map((h) => [h.name, h.date]));
      expect(byName.get('Maundy Thursday')).toBe(addDaysISO(easter, -3));
      expect(byName.get('Good Friday')).toBe(addDaysISO(easter, -2));
      expect(byName.get('Black Saturday')).toBe(addDaysISO(easter, -1));
    }
  });
});

describe('graph node labels', () => {
  it('keeps short titles and truncates long ones to one line', () => {
    expect(graphNodeLabel('Short title')).toBe('Short title');
    const long = graphNodeLabel('A very long project title that would otherwise overlap every neighbour label on the graph canvas');
    expect(long.length).toBeLessThanOrEqual(32);
    expect(long.endsWith('\u2026')).toBe(true);
  });
});

describe('analytics chart container', () => {
  it('renders a responsive container instead of a fixed 680px width', () => {
    const { container } = renderWithProviders(
      <AnalyticsChart data={[{ date: '2026-12-14', created: 3, completed: 1 }, { date: '2026-12-15', created: 2, completed: 2 }]} />,
      { route: '/analytics' },
    );
    const responsive = container.querySelector('.recharts-responsive-container');
    expect(responsive).not.toBeNull();
  });
});

describe('theme switch in the shell', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
    document.documentElement.classList.remove('dark');
  });
  afterEach(() => {
    mock.restore();
    document.documentElement.classList.remove('dark');
  });

  it('switches theme from the sidebar and persists the choice', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <AppShell>
        <Routes>
          <Route path="/today" element={<h1>Today page</h1>} />
        </Routes>
      </AppShell>,
      { route: '/today' },
    );
    await screen.findByRole('heading', { name: 'Today page' });
    await user.click(screen.getByRole('button', { name: 'Theme: light' }));
    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(false);
    });
    expect(localStorage.getItem('akashi-theme')).toBe('light');
    await user.click(screen.getByRole('button', { name: 'Theme: dark' }));
    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });
  });
});

describe('audit fixes: link navigation, inbox, search, notes project', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('goal link Open navigates to the linked project', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/goals" element={<Goals />} />
        <Route path="/projects" element={<h1>Projects page</h1>} />
      </Routes>,
      { route: '/goals' },
    );
    await user.click(await screen.findByRole('button', { name: /Run a 10k race/ }));
    const links = await screen.findByLabelText('Linked projects & tasks');
    const open = within(links).getByRole('button', { name: 'Open' });
    await user.click(open);
    expect(await screen.findByRole('heading', { name: 'Projects page' })).toBeInTheDocument();
  });

  it('inbox items disappear after conversion and the toast links to the new item', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Inbox />, { route: '/inbox' });
    expect(await screen.findByText('Idea: gift for Ana')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Convert' }));
    expect(await screen.findByText(/Converted/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open converted item' });
    expect(link).toHaveAttribute('href', expect.stringMatching(/^\/tasks\?open=/));
    await waitFor(() => {
      expect(screen.queryByText('Idea: gift for Ana')).not.toBeInTheDocument();
    });
    expect(mock.items('tasks').some((t) => t.title === 'Idea: gift for Ana')).toBe(true);
  });

  it('search filters by every type and opens the result', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/search" element={<Search />} />
        <Route path="/decisions" element={<h1>Decisions page</h1>} />
      </Routes>,
      { route: '/search' },
    );
    const typeSelect = await screen.findByLabelText('Type');
    expect(within(typeSelect).getByRole('option', { name: 'Decisions' })).toBeInTheDocument();
    expect(within(typeSelect).getByRole('option', { name: 'Expenses' })).toBeInTheDocument();
    await user.selectOptions(typeSelect, 'decision');
    await user.type(screen.getByLabelText('Query'), 'hosting region');
    await user.click(await screen.findByRole('button', { name: /Choose hosting region/ }));
    expect(await screen.findByRole('heading', { name: 'Decisions page' })).toBeInTheDocument();
  });

  it('notes can be assigned to a project from the detail', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Notes />, { route: '/notes' });
    const noteButtons = await screen.findAllByRole('button', { name: /^Reading notes/ });
    await user.click(noteButtons[0]);
    await screen.findByLabelText('Project');
    await user.selectOptions(screen.getByLabelText('Project'), 'proj-1');
    await user.click(screen.getByRole('button', { name: 'Save project' }));
    await waitFor(() => {
      expect(mock.items('notes').find((n) => n.id === 'note-1')?.projectId).toBe('proj-1');
    });
  });
});

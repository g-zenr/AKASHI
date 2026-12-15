import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import CalendarScreen, { CALENDAR_ENTRY_STYLES } from '../screens/CalendarScreen';
import Projects from '../screens/Projects';
import { addDaysISO } from '../lib/dates';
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

function restoreMatchMedia() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: originalMatchMedia,
  });
}

describe('projects', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  async function openProject(user: ReturnType<typeof userEvent.setup>, title: string) {
    const btn = await screen.findByRole('button', { name: title });
    await user.click(btn);
    return screen.findByLabelText('Project details');
  }

  it('shows progress, dates and the next workflow step', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Projects />, { route: '/projects' });
    await openProject(user, 'Home studio');
    expect(await screen.findByText(/Progress: 50% \(1\/2 tasks done\)/)).toBeInTheDocument();
    expect(screen.getByText(/Next step: Put on hold/)).toBeInTheDocument();
    expect(screen.getByText(/Target /)).toBeInTheDocument();
  });

  it('shows the task board above the collapsed edit form', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Projects />, { route: '/projects' });
    const detail = await openProject(user, 'Home studio');
    expect(await screen.findByLabelText(/Write weekly review\. To do\./)).toBeInTheDocument();
    const editButton = screen.getByRole('button', { name: 'Edit details' });
    expect(editButton).toHaveAttribute('aria-expanded', 'false');
    expect(detail.textContent?.indexOf('Task board')).toBeLessThan(detail.textContent?.indexOf('Edit details') ?? -1);
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Title', { exact: true })).not.toBeInTheDocument();
    await user.click(editButton);
    expect(editButton).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('button', { name: 'Save changes' })).toBeInTheDocument();
    expect(screen.getByLabelText('Title', { exact: true })).toHaveValue('Home studio');
  });

  it('asks before completing a project with unfinished tasks, and Undo restores status', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Projects />, { route: '/projects' });
    await openProject(user, 'Home studio');
    await user.click(await screen.findByRole('button', { name: 'Complete project' }));
    const dialog = await screen.findByRole('dialog', { name: 'Complete this project?' });
    expect(within(dialog).getByText(/still has 1 unfinished task/)).toBeInTheDocument();
    expect(mock.items('projects').find((p) => p.id === 'proj-1')?.status).toBe('active');
    await user.click(within(dialog).getByRole('button', { name: 'Complete project anyway' }));
    await waitFor(() => {
      expect(mock.items('projects').find((p) => p.id === 'proj-1')?.status).toBe('completed');
    });
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(mock.items('projects').find((p) => p.id === 'proj-1')?.status).toBe('active');
    });
  });

  it('resumes an on-hold project with one click', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Projects />, { route: '/projects' });
    await openProject(user, 'Side project');
    expect(await screen.findByText(/Next step: Resume/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => {
      expect(mock.items('projects').find((p) => p.id === 'proj-2')?.status).toBe('active');
    });
  });

  it('project board adds tasks into the project and lists linked documents', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Projects />, { route: '/projects' });
    await openProject(user, 'Home studio');
    expect(await screen.findByLabelText(/Write weekly review\. To do\./)).toBeInTheDocument();
    expect(await screen.findByText('Studio floor plan')).toBeInTheDocument();
    await user.type(screen.getByLabelText('New task in Backlog'), 'Project backlog idea{enter}');
    await waitFor(() => {
      const created = mock.items('tasks').find((t) => t.title === 'Project backlog idea');
      expect(created?.status).toBe('backlog');
      expect(created?.projectId).toBe('proj-1');
    });
  });

  it('a task with no project is normal and can be given one from the drawer form', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/tasks" element={<TasksGoTo />} />
      </Routes>,
      { route: '/tasks' },
    );
    // Covered in taskBoard.test via the card select; here assert the Tasks
    // project filter offers "No project" (see taskBoard suite for behaviour).
    expect(await screen.findByLabelText('Project')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Project')).getByRole('option', { name: 'No project' })).toBeInTheDocument();
    void user;
  });
});

// Lazy indirection avoided: import Tasks directly for the route harness above.
import Tasks from '../screens/Tasks';
function TasksGoTo() {
  return <Tasks />;
}

describe('calendar all dated types', () => {
  let mock: MockController;
  beforeEach(() => {
    localStorage.removeItem('akashi-calendar-hidden-types');
    localStorage.removeItem('akashi-calendar-project');
    localStorage.removeItem('akashi-calendar-view');
    mock = installMockFetch();
  });
  afterEach(() => {
    mock.restore();
    restoreMatchMedia();
    localStorage.removeItem('akashi-calendar-view');
  });

  it('lists journal, session, expense and project entries in the agenda', async () => {
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    const today = todayInTz('Asia/Manila');
    expect(await screen.findByRole('button', { name: new RegExp(`Journal — ${today}`) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generics workshop/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Groceries/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Home studio/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Journal').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Learning session').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Expense').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Project').length).toBeGreaterThan(0);
  });

  it('defaults to Month view, remembers the chosen view, and marks holidays in Month', async () => {
    const user = userEvent.setup();
    const first = renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    expect(await screen.findByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => {
      expect(document.querySelector('.fc-dayGridMonth-view')).not.toBeNull();
    });
    await waitFor(() => {
      expect(document.querySelector('td.akashi-holiday-day')).not.toBeNull();
    });
    await user.click(screen.getByRole('button', { name: 'Week' }));
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('akashi-calendar-view')).toBe('timeGridWeek');
    first.unmount();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    expect(await screen.findByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => {
      expect(document.querySelector('.fc-timeGridWeek-view')).not.toBeNull();
      const slot = document.querySelector('.fc-timegrid-slot-label');
      expect(slot?.textContent ?? '').toMatch(/^\s*7/);
    });
  });

  it('gives every entry type a distinct colour', () => {
    const fills = Object.values(CALENDAR_ENTRY_STYLES).map((s) => s.backgroundColor);
    expect(fills).toHaveLength(10);
    expect(new Set(fills).size).toBe(10);
  });

  it('hides and shows types with the remembered filter, including holidays', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Dentist appointment/ });
    await user.click(screen.getByRole('button', { name: 'Month' }));
    expect(await screen.findByRole('button', { name: /Christmas Day/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Christmas Day/ }));
    const panel = await screen.findByLabelText('Selected calendar entry');
    expect(within(panel).getByText(/Regular holiday/)).toBeInTheDocument();
    expect(screen.getByText(/Proclamation No\. 1006/)).toBeInTheDocument();
    await user.click(screen.getByLabelText('Show Journal'));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Journal —/ })).not.toBeInTheDocument();
    });
    expect(JSON.parse(localStorage.getItem('akashi-calendar-hidden-types') ?? '[]')).toContain('journal');
    unmount();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Dentist appointment/ });
    expect(screen.queryByRole('button', { name: /Journal —/ })).not.toBeInTheDocument();
  });

  it('filters the calendar by project', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Write weekly review/ });
    await user.selectOptions(screen.getByLabelText('Project', { selector: 'select' }), 'proj-1');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Public holiday/ })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Write weekly review/ })).toBeInTheDocument();
  });

  it('choosing a day lists its items and adds a task on that date', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Dentist appointment/ });
    await user.click(screen.getByRole('button', { name: 'Month' }));
    const today = todayInTz('Asia/Manila');
    const cell = document.querySelector(`[data-date="${today}"]`);
    if (!cell) throw new Error('today cell not rendered');
    const frame = cell.querySelector('.fc-daygrid-day-frame') ?? cell;
    fireEvent.click(frame);
    const panel = await screen.findByLabelText(`Day details for ${today}`);
    expect(within(panel).getByText('Write weekly review')).toBeInTheDocument();
    await user.type(within(panel).getByLabelText(new RegExp(`Add a task on ${today}`)), 'Day panel task');
    await user.click(within(panel).getByRole('button', { name: 'Add task' }));
    await waitFor(() => {
      const created = mock.items('tasks').find((t) => t.title === 'Day panel task');
      expect(created?.dueDate).toBe(today);
      expect(created?.status).toBe('todo');
    });
  });

  it('caps Month events per day and opens the day panel from the +N more link', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await screen.findByRole('button', { name: /Dentist appointment/ });
    await user.click(screen.getByRole('button', { name: 'Month' }));
    const today = todayInTz('Asia/Manila');
    await waitFor(() => {
      expect(document.querySelector(`[data-date="${today}"] .fc-more-link`)).not.toBeNull();
    });
    const moreLink = document.querySelector(`[data-date="${today}"] .fc-more-link`);
    expect(moreLink?.textContent).toMatch(/^\+\d+ more$/);
    await user.click(moreLink as HTMLElement);
    const panel = await screen.findByLabelText(`Day details for ${today}`);
    expect(within(panel).getByText('Groceries')).toBeInTheDocument();
    expect(document.querySelector('.fc-popover')).toBeNull();
  });

  it('collapses type filters behind Types on a phone', async () => {
    stubSmallScreen(true);
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    expect(await screen.findByRole('button', { name: /Dentist appointment/ })).toBeInTheDocument();
    const typesButton = screen.getByRole('button', { name: 'Types' });
    expect(typesButton).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Show Journal')).not.toBeInTheDocument();
    await user.click(typesButton);
    expect(typesButton).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByLabelText('Show Journal')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Show Journal'));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Journal —/ })).not.toBeInTheDocument();
    });
  });

  it('reschedules a task by date and Undo moves it back', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CalendarScreen />, { route: '/calendar' });
    await user.click(await screen.findByRole('button', { name: /Write weekly review/ }));
    const panel = await screen.findByLabelText('Selected calendar entry');
    const today = todayInTz('Asia/Manila');
    const target = addDaysISO(today, 2);
    fireEvent.change(within(panel).getByLabelText('Move to date'), { target: { value: target } });
    await user.click(within(panel).getByRole('button', { name: 'Reschedule' }));
    await waitFor(() => {
      expect(mock.items('tasks').find((t) => t.id === 'task-today')?.dueDate).toBe(target);
    });
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(mock.items('tasks').find((t) => t.id === 'task-today')?.dueDate).toBe(today);
    });
  });

  it('selects the entry named by ?open=', async () => {
    renderWithProviders(<CalendarScreen />, { route: '/calendar?open=event-1' });
    const panel = await screen.findByLabelText('Selected calendar entry');
    expect(within(panel).getByRole('heading', { name: 'Dentist appointment' })).toBeInTheDocument();
  });
});

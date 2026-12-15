import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Bookmarks from '../screens/Bookmarks';
import Journal from '../screens/Journal';
import { todayInTz } from '../lib/format';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

describe('journal', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('lists entries and creates today’s entry by local date', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Journal />, { route: '/journal' });
    expect(await screen.findByText('Shipped the prototype and went for a walk.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New entry' }));
    const dateInput = screen.getByLabelText('Entry date');
    const expectedToday = todayInTz('Asia/Manila');
    expect(dateInput).toHaveValue(expectedToday);

    await user.type(screen.getByLabelText('Entry'), 'A good day of building.');
    await user.click(screen.getByRole('button', { name: 'Save entry' }));

    expect(await screen.findByText(new RegExp(`Journal entry for ${expectedToday} saved`))).toBeInTheDocument();
    const created = mock.items('journal').find((j) => j.body.includes('good day of building'));
    expect(created?.startDate).toBe(expectedToday);
    expect(created?.title).toBe(`Journal — ${expectedToday}`);
  });

  it('applies a template prompt to an empty entry', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Journal />, { route: '/journal' });
    await screen.findByText('Shipped the prototype and went for a walk.');
    await user.click(screen.getByRole('button', { name: 'New entry' }));
    await user.selectOptions(screen.getByLabelText('Template'), 'gratitude');
    expect((screen.getByLabelText('Entry') as HTMLTextAreaElement).value).toContain('Three good things');
  });

  it('appends a template below existing text and Undo restores only the text', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Journal />, { route: '/journal' });
    await screen.findByText('Shipped the prototype and went for a walk.');
    await user.click(screen.getByRole('button', { name: 'New entry' }));
    const entry = screen.getByLabelText('Entry') as HTMLTextAreaElement;
    await user.type(entry, 'Wrote in the morning.');
    await user.selectOptions(screen.getByLabelText('Template'), 'daily');
    expect(entry.value).toBe('Wrote in the morning.\n\nWhat happened today?\n\nWhat am I grateful for?\n\nWhat will tomorrow bring?');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(entry.value).toBe('Wrote in the morning.');
  });
});

describe('bookmarks', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('opens safe links in a new tab with noopener', async () => {
    renderWithProviders(<Bookmarks />, { route: '/library/bookmarks' });
    const open = await screen.findByRole('link', { name: /Open Akashi architecture notes in a new tab/ });
    expect(open).toHaveAttribute('href', 'https://example.com/akashi/architecture');
    expect(open).toHaveAttribute('target', '_blank');
    expect(open.getAttribute('rel')).toContain('noopener');
  });

  it('rejects unsafe URL schemes without saving', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Bookmarks />, { route: '/library/bookmarks' });
    await screen.findByRole('link', { name: /Open Akashi architecture notes/ });
    const before = mock.items('bookmarks').length;

    await user.click(screen.getByRole('button', { name: 'New bookmark' }));
    await user.type(screen.getByLabelText('Title'), 'Sneaky script link');
    await user.type(screen.getByLabelText('URL'), 'javascript:alert(1)');
    await user.click(screen.getByRole('button', { name: 'Save bookmark' }));

    expect(await screen.findByText('Only http:// and https:// links can be saved.')).toBeInTheDocument();
    expect(mock.items('bookmarks')).toHaveLength(before);
    expect(mock.calls.some((c) => c.method === 'POST' && c.path.endsWith('/bookmarks'))).toBe(false);
  });

  it('warns about a duplicate URL and saves only after confirmation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Bookmarks />, { route: '/library/bookmarks' });
    await screen.findByRole('link', { name: /Open Akashi architecture notes/ });

    await user.click(screen.getByRole('button', { name: 'New bookmark' }));
    await user.type(screen.getByLabelText('Title'), 'Same article again');
    await user.type(screen.getByLabelText('URL'), 'https://example.com/akashi/architecture/');
    await user.click(screen.getByRole('button', { name: 'Save bookmark' }));

    expect(await screen.findByText(/A bookmark with this URL already exists/)).toBeInTheDocument();
    expect(mock.items('bookmarks')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(mock.items('bookmarks')).toHaveLength(3));
    expect(await screen.findByText(/Bookmark “Same article again” saved/)).toBeInTheDocument();
  });
});

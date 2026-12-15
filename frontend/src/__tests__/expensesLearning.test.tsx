import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Expenses from '../screens/Expenses';
import Learning from '../screens/Learning';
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

describe('expenses', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('summarizes income and expenses per currency, never mixing currencies', async () => {
    renderWithProviders(<Expenses />, { route: '/expenses' });
    const summary = await screen.findByLabelText('Summaries by currency');
    expect(within(summary).getByText('50,000.00 PHP')).toBeInTheDocument();
    expect(within(summary).getByText('1,250.50 PHP')).toBeInTheDocument();
    expect(within(summary).getByText('25.99 USD')).toBeInTheDocument();
    expect(screen.getByText('+50,000.00 PHP')).toBeInTheDocument();
    expect(screen.getByText('−1,250.50 PHP')).toBeInTheDocument();
    const summaryScroll = screen.getByRole('region', { name: 'Summaries by currency, scrollable' });
    expect(summaryScroll).toHaveAttribute('tabindex', '0');
    expect(summaryScroll).toHaveClass('overflow-x-auto');
    expect(summary).not.toHaveClass('overflow-x-auto');
  });

  it('formats amounts with the account locale from Settings', async () => {
    mock.setLocale('de-DE');
    renderWithProviders(<Expenses />, { route: '/expenses' });
    expect(await screen.findByText('48.749,50 PHP')).toBeInTheDocument();
    expect(screen.getByText('−1.250,50 PHP')).toBeInTheDocument();
  });

  it('rejects amounts with too many decimal places for the currency', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Expenses />, { route: '/expenses' });
    await screen.findByText('−1,250.50 PHP');

    await user.click(screen.getByRole('button', { name: 'New entry' }));
    const form = screen.getByLabelText('New expense or income');
    await user.type(within(form).getByLabelText('Title'), 'Team lunch');
    await user.type(within(form).getByPlaceholderText('Food'), 'Food');
    await user.type(within(form).getByLabelText('Amount'), '12.345');
    await user.click(within(form).getByRole('button', { name: 'Save entry' }));

    expect(await screen.findByText('PHP amounts allow at most 2 decimal places.')).toBeInTheDocument();
    expect(mock.items('expenses')).toHaveLength(3);
  });

  it('rejects fractional amounts for zero-decimal currencies like JPY', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Expenses />, { route: '/expenses' });
    await screen.findByText('−1,250.50 PHP');

    await user.click(screen.getByRole('button', { name: 'New entry' }));
    const form = screen.getByLabelText('New expense or income');
    await user.type(within(form).getByLabelText('Title'), 'Train ticket');
    await user.type(within(form).getByPlaceholderText('Food'), 'Travel');
    await user.type(within(form).getByLabelText('Amount'), '1000.5');
    await user.selectOptions(within(form).getByLabelText('Currency'), 'JPY');
    await user.click(within(form).getByRole('button', { name: 'Save entry' }));

    expect(await screen.findByText('JPY amounts have no decimal places.')).toBeInTheDocument();
    expect(mock.items('expenses')).toHaveLength(3);
  });

  it('stores a valid grouped amount as exact integer minor units', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Expenses />, { route: '/expenses' });
    await screen.findByText('−1,250.50 PHP');

    await user.click(screen.getByRole('button', { name: 'New entry' }));
    const form = screen.getByLabelText('New expense or income');
    await user.type(within(form).getByLabelText('Title'), 'Team lunch');
    await user.type(within(form).getByPlaceholderText('Food'), 'Food');
    await user.type(within(form).getByLabelText('Amount'), '1,000.00');
    await user.click(within(form).getByRole('button', { name: 'Save entry' }));

    expect(await screen.findByText(/Saved expense “Team lunch” — 1,000\.00 PHP/)).toBeInTheDocument();
    const stored = mock.items('expenses').find((e) => e.title === 'Team lunch');
    expect(stored?.amountMinor).toBe(100000);
    expect(Number.isInteger(stored?.amountMinor)).toBe(true);
    expect(stored?.currency).toBe('PHP');
  });

  it('exports CSV with amount_minor integers and exact decimal amounts', async () => {
    const user = userEvent.setup();
    const urlStub = stubObjectUrl();
    try {
      renderWithProviders(<Expenses />, { route: '/expenses' });
      await screen.findByText('−1,250.50 PHP');
      await user.click(screen.getByRole('button', { name: 'Export CSV' }));
      expect(await screen.findByText(/Expenses exported as CSV/)).toBeInTheDocument();
      await waitFor(() => expect(urlStub.created.length).toBeGreaterThan(0));
      const text = await urlStub.created[0].text();
      expect(text).toContain('amount_minor');
      expect(text).toContain('Groceries');
      expect(text).toContain('125050');
      expect(text).toContain('"1,250.50"');
    } finally {
      urlStub.restore();
    }
  });
});

describe('learning', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('shows session totals and records a new session', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Learning />, { route: '/learning' });
    await user.click(await screen.findByRole('button', { name: /TypeScript deep dive/ }));

    expect(await screen.findByText(/45 minutes studied/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Session title'), 'Hooks deep dive');
    await user.type(screen.getByLabelText('Minutes'), '30');
    await user.click(screen.getByRole('button', { name: 'Record session' }));

    expect(await screen.findByText(/Session “Hooks deep dive” recorded \(30 minutes\)/)).toBeInTheDocument();
    expect(await screen.findByText(/\(75 minutes total\)/)).toBeInTheDocument();
    const stored = mock.items('sessions').find((s) => s.title === 'Hooks deep dive');
    expect(stored?.data.minutes).toBe(30);
    expect(stored?.parentId).toBe('learn-1');
  });

  it('rejects fractional or negative session minutes', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Learning />, { route: '/learning' });
    await user.click(await screen.findByRole('button', { name: /TypeScript deep dive/ }));
    await screen.findByText(/45 minutes studied/);

    await user.type(screen.getByLabelText('Session title'), 'Bad session');
    await user.type(screen.getByLabelText('Minutes'), '1.5');
    await user.click(screen.getByRole('button', { name: 'Record session' }));

    expect(await screen.findByText('Minutes must be a whole number of 0 or more.')).toBeInTheDocument();
    expect(mock.items('sessions')).toHaveLength(1);
  });
});

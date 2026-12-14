import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureDialog } from '../shell/CaptureDialog';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

describe('quick capture', () => {
  let mock: MockController;

  beforeEach(() => {
    mock = installMockFetch();
  });

  afterEach(() => {
    mock.restore();
  });

  it('captures an item to the inbox through the API contract', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(<CaptureDialog open onClose={onClose} initialType="inbox" />);
    await waitFor(() => expect(screen.queryByText(/Create a workspace in Settings before capturing/)).toBeNull());

    await user.type(screen.getByLabelText(/What’s on your mind\?/), 'Call the plumber');
    await user.type(screen.getByLabelText(/Details \(optional\)/), 'Kitchen sink leaks');
    await user.click(screen.getByRole('button', { name: /^Capture$/ }));

    expect(await screen.findByText(/Captured to your inbox/)).toBeInTheDocument();
    expect(screen.getByText(/Call the plumber/)).toBeInTheDocument();

    const post = mock.calls.find((c) => c.method === 'POST' && c.path.endsWith('/inbox'));
    expect(post?.body?.title).toBe('Call the plumber');
    expect(mock.items('inbox').some((i) => i.title === 'Call the plumber')).toBe(true);
  });

  it('undoes a capture by moving it to trash', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CaptureDialog open onClose={vi.fn()} initialType="inbox" />);
    await waitFor(() => expect(screen.queryByText(/Create a workspace in Settings before capturing/)).toBeNull());

    await user.type(screen.getByLabelText(/What’s on your mind\?/), 'Temporary thought');
    await user.click(screen.getByRole('button', { name: /^Capture$/ }));
    expect(await screen.findByText(/Captured to your inbox/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Undo$/ }));
    expect(await screen.findByText(/Capture undone/)).toBeInTheDocument();
    await waitFor(() => {
      expect(mock.items('inbox').find((i) => i.title === 'Temporary thought')?.deletedAt).toBeTruthy();
    });
  });
});

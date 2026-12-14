import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Decisions from '../screens/Decisions';
import Documents from '../screens/Documents';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

/** XHR stub that forwards to the mock fetch handler and reports one progress tick. */
function installFakeXhr() {
  class FakeXhr {
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
    status = 0;
    responseText = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private method = 'GET';
    private url = '';
    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader() {
      // Header values are the API client's business; the mock fetch ignores them here.
    }
    send(body?: BodyInit) {
      void (async () => {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
        const res = await globalThis.fetch(this.url, { method: this.method, body });
        this.status = res.status;
        this.responseText = await res.text();
        this.onload?.();
      })();
    }
  }
  const original = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
  return () => {
    globalThis.XMLHttpRequest = original;
  };
}

describe('documents', () => {
  let mock: MockController;
  let restoreXhr: () => void;
  beforeEach(() => {
    mock = installMockFetch();
    restoreXhr = installFakeXhr();
  });
  afterEach(() => {
    restoreXhr();
    mock.restore();
  });

  it('rejects oversize files client-side without uploading', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Documents />, { route: '/library/documents' });
    await screen.findByRole('button', { name: /Select|Studio floor plan/ }).catch(async () => {
      await screen.findByText('Studio floor plan');
    });

    const file = new File(['hello'], 'big.pdf', { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: 26 * 1024 * 1024 });
    await user.upload(screen.getByLabelText('File'), file);
    await user.click(screen.getByRole('button', { name: 'Upload document' }));

    expect(await screen.findByText(/too large \(25 MiB maximum\)/)).toBeInTheDocument();
    expect(mock.calls.some((c) => c.method === 'POST' && c.path.endsWith('/documents'))).toBe(false);
  });

  it('rejects disallowed file types', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Documents />, { route: '/library/documents' });
    await screen.findByText('Studio floor plan');
    const file = new File(['MZ'], 'evil.exe', { type: 'application/octet-stream' });
    // fireEvent bypasses the picker's accept filter, as drag-and-drop would.
    fireEvent.change(screen.getByLabelText('File'), { target: { files: [file] } });
    await user.click(screen.getByRole('button', { name: 'Upload document' }));
    expect(await screen.findByText(/file type is not allowed/)).toBeInTheDocument();
    expect(mock.items('documents')).toHaveLength(1);
  });

  it('uploads a supported file with progress and lists it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Documents />, { route: '/library/documents' });
    await screen.findByText('Studio floor plan');

    const file = new File(['notes'], 'notes.pdf', { type: 'application/pdf' });
    await user.upload(screen.getByLabelText('File'), file);
    await user.click(screen.getByRole('button', { name: 'Upload document' }));

    expect(await screen.findByText(/Uploaded “notes\.pdf”/)).toBeInTheDocument();
    await waitFor(() => expect(mock.items('documents').some((d) => d.title === 'notes.pdf')).toBe(true));
    expect((await screen.findAllByText('notes.pdf')).length).toBeGreaterThan(0);
  });

  it('moves a document to trash and restores it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Documents />, { route: '/library/documents' });
    await screen.findByText('Studio floor plan');

    await user.click(screen.getByRole('button', { name: 'Move Studio floor plan to trash' }));
    expect(await screen.findByText(/Moved “Studio floor plan” to trash/)).toBeInTheDocument();

    await user.click(screen.getByLabelText('Show trash'));
    const restore = await screen.findByRole('button', { name: 'Restore Studio floor plan' });
    await user.click(restore);
    expect(await screen.findByText(/Restored “Studio floor plan”/)).toBeInTheDocument();

    await user.click(screen.getByLabelText('Show trash'));
    expect(await screen.findByText('Studio floor plan')).toBeInTheDocument();
  });
});

describe('decisions', () => {
  let mock: MockController;
  beforeEach(() => {
    mock = installMockFetch();
  });
  afterEach(() => mock.restore());

  it('records alternatives, rationale, outcome, and review date', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Decisions />, { route: '/decisions' });
    await screen.findByRole('button', { name: /Choose hosting region/ });

    await user.click(screen.getByRole('button', { name: 'New decision' }));
    await user.type(screen.getByLabelText('Title'), 'Pick a database');
    await user.type(screen.getByLabelText('Alternatives considered (one per line)'), 'Postgres\nMySQL');
    await user.type(screen.getByLabelText('Rationale'), 'Postgres handles our JSON and full-text needs in one system.');
    await user.type(screen.getByLabelText('Outcome'), 'Postgres');
    const review = screen.getByLabelText('Review date');
    await user.type(review, '2027-01-31');
    await user.click(screen.getByRole('button', { name: 'Record decision' }));

    expect(await screen.findByText(/Decision “Pick a database” recorded/)).toBeInTheDocument();
    const stored = mock.items('decisions').find((d) => d.title === 'Pick a database');
    expect(stored?.data.alternatives).toEqual(['Postgres', 'MySQL']);
    expect(stored?.data.outcome).toBe('Postgres');
    expect(stored?.data.reviewDate).toBe('2027-01-31');
    expect(stored?.data.rationale).toContain('full-text');
  });

  it('shows the recorded alternatives and rationale for the seed decision', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Decisions />, { route: '/decisions' });
    await user.click(await screen.findByRole('button', { name: /Choose hosting region/ }));
    const details = screen.getByLabelText('Decision details');
    // Singapore is recorded both as an alternative and as the outcome.
    expect(within(details).getAllByText('Singapore').length).toBeGreaterThanOrEqual(2);
    expect(within(details).getByText('Frankfurt')).toBeInTheDocument();
    expect(within(details).getAllByText(/closest to the primary user/).length).toBeGreaterThan(0);
  });

  it('supersedes without rewriting the original decision', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Decisions />, { route: '/decisions' });
    await user.click(await screen.findByRole('button', { name: /Choose hosting region/ }));

    await user.click(screen.getByRole('button', { name: 'Supersede…' }));
    const titleInput = screen.getByLabelText('New decision title');
    await user.clear(titleInput);
    await user.type(titleInput, 'Choose hosting region v2');
    await user.type(screen.getByLabelText('New outcome'), 'Frankfurt');
    await user.type(screen.getByLabelText('New rationale'), 'Costs in Singapore rose sharply.');
    await user.click(screen.getByRole('button', { name: 'Create replacement decision' }));

    expect(await screen.findByText(/superseded by “Choose hosting region v2”/)).toBeInTheDocument();

    const original = mock.items('decisions').find((d) => d.id === 'decision-1');
    expect(original?.title).toBe('Choose hosting region');
    expect(original?.body).toContain('low latency');
    expect(original?.data.outcome).toBe('Singapore');
    expect(original?.status).toBe('superseded');

    const replacement = mock.items('decisions').find((d) => d.title === 'Choose hosting region v2');
    expect(replacement?.data.outcome).toBe('Frankfurt');
    const linkCall = mock.calls.find((c) => c.method === 'POST' && c.path.endsWith('/links'));
    expect(linkCall?.body).toMatchObject({
      sourceId: replacement?.id,
      targetId: 'decision-1',
      relation: 'supersedes',
    });
  });
});

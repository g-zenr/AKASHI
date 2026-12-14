import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { AuthProvider } from '../auth/AuthContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { WorkspaceProvider } from '../workspace/WorkspaceContext';
import { installMockFetch, type MockController } from '../test/mockApi';

const hoisted = vi.hoisted(() => {
  const holder: { listener: ((event: string, session: unknown) => void) | null } = { listener: null };
  const fakeUser = {
    id: 'user-1',
    email: 'owner@example.test',
    aud: 'authenticated',
    role: 'authenticated',
    created_at: '2026-12-01T00:00:00.000Z',
    app_metadata: {},
    user_metadata: {},
  };
  const fakeSession = {
    access_token: 'test-token',
    refresh_token: 'test-refresh',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: fakeUser,
  };
  const signInWithPassword = vi.fn(async ({ password }: { email: string; password: string }) => {
    if (password === 'password123') {
      holder.listener?.('SIGNED_IN', fakeSession);
      return { data: { user: fakeUser, session: fakeSession }, error: null };
    }
    return {
      data: { user: null, session: null },
      error: { name: 'AuthApiError', message: 'Invalid login credentials' },
    };
  });
  return { holder, signInWithPassword };
});

vi.mock('@supabase/auth-js', () => ({
  GoTrueClient: class {
    async getSession() { return { data: { session: null } }; }
    onAuthStateChange(cb: (event: string, session: unknown) => void) {
      hoisted.holder.listener = cb;
      queueMicrotask(() => cb('INITIAL_SESSION', null));
      return { data: { subscription: { unsubscribe: () => undefined } } };
    }
    signInWithPassword = hoisted.signInWithPassword;
    async signOut() { return { error: null }; }
  },
}));

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <WorkspaceProvider>
            <MemoryRouter initialEntries={['/login']}>
              <App />
            </MemoryRouter>
          </WorkspaceProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('login', () => {
  let mock: MockController;

  beforeEach(() => {
    mock = installMockFetch();
    hoisted.signInWithPassword.mockClear();
  });

  afterEach(() => {
    mock.restore();
  });

  it('shows an error for bad credentials', async () => {
    const user = userEvent.setup();
    renderApp();
    await user.type(await screen.findByLabelText(/^Email$/), 'owner@example.test');
    await user.type(screen.getByLabelText(/^Password$/), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(await screen.findByText(/Email or password is incorrect/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('signs in through @supabase/auth-js and lands on Today', async () => {
    const user = userEvent.setup();
    renderApp();
    await user.type(await screen.findByLabelText(/^Email$/), 'owner@example.test');
    await user.type(screen.getByLabelText(/^Password$/), 'password123');
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));

    expect(await screen.findByRole('heading', { name: 'Today' }, { timeout: 5000 })).toBeInTheDocument();
    expect(hoisted.signInWithPassword).toHaveBeenCalledWith({
      email: 'owner@example.test',
      password: 'password123',
    });
  });
});

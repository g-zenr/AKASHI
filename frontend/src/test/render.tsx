import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderOptions } from '@testing-library/react';
import type { Session } from '@supabase/auth-js';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from '../auth/AuthContext';
import { LocaleProvider } from '../locale/LocaleContext';
import { ThemeProvider } from '../theme/ThemeContext';
import { WorkspaceProvider } from '../workspace/WorkspaceContext';

export function makeSession(): Session {
  return {
    access_token: 'test-token',
    refresh_token: 'test-refresh',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: {
      id: 'user-1',
      email: 'owner@example.test',
      aud: 'authenticated',
      role: 'authenticated',
      created_at: '2026-12-01T00:00:00.000Z',
      app_metadata: {},
      user_metadata: {},
    } as Session['user'],
  };
}

export function renderWithProviders(
  ui: ReactElement,
  options: {
    route?: string;
    session?: Session | null;
    renderOptions?: RenderOptions;
  } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: 'always' },
      mutations: { retry: false, networkMode: 'always' },
    },
  });
  const session = options.session === undefined ? makeSession() : options.session;
  const result = render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthContext.Provider
          value={{
            loading: false,
            configError: null,
            session,
            user: session?.user ?? null,
            appName: 'Akashi',
            signIn: async () => ({ error: null }),
            signOutUser: async () => undefined,
          }}
        >
          <LocaleProvider>
            <WorkspaceProvider>
              <MemoryRouter initialEntries={[options.route ?? '/']}>{ui}</MemoryRouter>
            </WorkspaceProvider>
          </LocaleProvider>
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
    options.renderOptions,
  );
  return { queryClient, ...result };
}

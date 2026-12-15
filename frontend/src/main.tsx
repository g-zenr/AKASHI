import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth/AuthContext';
import './index.css';
import { LocaleProvider } from './locale/LocaleContext';
import { OfflineProvider } from './offline/OfflineContext';
import { ThemeProvider } from './theme/ThemeContext';
import { WorkspaceProvider } from './workspace/WorkspaceContext';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  void import('virtual:pwa-register')
    .then(({ registerSW }) => registerSW({ immediate: true }))
    .catch(() => undefined);
}

// WP12 PERF-07: the default landing route is /today; start downloading
// its chunk during boot (in parallel with the entry chunk) instead of
// after auth resolves and the lazy route mounts.
if (typeof window !== 'undefined') {
  void import('./screens/Today').catch(() => undefined);
}

const queryClient = new QueryClient({
  defaultOptions: {
    // 'always': offline task/note mutations must still run so they can be
    // queued in IndexedDB, and queries must run to serve offline cache
    // fallbacks instead of pausing forever while offline.
    queries: { retry: 1, staleTime: 30_000, networkMode: 'always' },
    mutations: { retry: 0, networkMode: 'always' },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <LocaleProvider>
          <WorkspaceProvider>
            <OfflineProvider>
              <BrowserRouter>
                <App />
              </BrowserRouter>
            </OfflineProvider>
          </WorkspaceProvider>
          </LocaleProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);

import { Suspense, lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { BrandLockup } from './components/Brand';
import { LoadingState } from './components/States';
import { AppShell } from './shell/AppShell';

const Login = lazy(() => import('./screens/Login'));
const Today = lazy(() => import('./screens/Today'));
const Inbox = lazy(() => import('./screens/Inbox'));
const Tasks = lazy(() => import('./screens/Tasks'));
const Notes = lazy(() => import('./screens/Notes'));
const Projects = lazy(() => import('./screens/Projects'));
const Search = lazy(() => import('./screens/Search'));
const Settings = lazy(() => import('./screens/Settings'));
const Trash = lazy(() => import('./screens/Trash'));

function Screen({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div aria-busy="true">
          <LoadingState label="Loading page" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function BootScreen() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-4">
      <BrandLockup />
      <p role="status" className="text-sm text-zinc-500">Loading Akashi…</p>
    </main>
  );
}

function Protected() {
  const { loading, session } = useAuth();
  if (loading) return <BootScreen />;
  if (!session) return <Navigate to="/login" replace />;
  return <AppShell />;
}

export default function App() {
  return (
    <Routes>
      <Route
        path="/login"
        element={
          <Screen>
            <Login />
          </Screen>
        }
      />
      <Route element={<Protected />}>
        <Route index element={<Navigate to="/today" replace />} />
        <Route path="today" element={<Screen><Today /></Screen>} />
        <Route path="inbox" element={<Screen><Inbox /></Screen>} />
        <Route path="tasks" element={<Screen><Tasks /></Screen>} />
        <Route path="notes" element={<Screen><Notes /></Screen>} />
        <Route path="projects" element={<Screen><Projects /></Screen>} />
        <Route path="search" element={<Screen><Search /></Screen>} />
        <Route path="settings" element={<Screen><Settings /></Screen>} />
        <Route path="trash" element={<Screen><Trash /></Screen>} />
        <Route path="*" element={<Navigate to="/today" replace />} />
      </Route>
    </Routes>
  );
}

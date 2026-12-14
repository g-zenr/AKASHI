import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { BrandLockup } from '../components/Brand';
import { btnPrimary, inputCls, labelCls } from '../components/ui';

export default function Login() {
  const { session, loading, configError, signIn, appName } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { error: err } = await signIn(email.trim(), password);
    setBusy(false);
    if (err) {
      setError(err === 'Invalid login credentials' ? 'Email or password is incorrect.' : err);
      return;
    }
    navigate('/today', { replace: true });
  }

  if (!loading && session) return <Navigate to="/today" replace />;
  if (loading) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-4">
        <p role="status" className="text-sm text-zinc-500">Loading…</p>
      </main>
    );
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <BrandLockup />
          <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">
            {appName === 'Akashi' ? 'Everything worth remembering.' : appName}
          </p>
        </div>
        <section aria-label="Sign in" className="rounded-xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <h1 className="mb-4 text-lg font-semibold text-zinc-950 dark:text-zinc-50">Sign in</h1>
          {configError ? (
            <p role="alert" className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              Could not load sign-in configuration ({configError.message}). Is the API running on port 8080?
            </p>
          ) : null}
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className={labelCls}>Email</label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                data-autofocus
                className={inputCls}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="login-password" className={labelCls}>Password</label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                className={inputCls}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
            ) : null}
            <button type="submit" className={`${btnPrimary} w-full`} disabled={busy || Boolean(configError)}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">
            This is a private, single-owner workspace. Accounts are provisioned by the owner; there is no public sign-up.
          </p>
        </section>
      </div>
    </main>
  );
}

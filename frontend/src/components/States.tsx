import { Link } from 'react-router-dom';
import type { Item } from '../api/types';
import { btnGhost } from './ui';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-16 animate-pulse rounded-lg border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900" aria-hidden />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  message,
  action,
}: {
  title: string;
  message?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-zinc-300 px-4 py-10 text-center dark:border-zinc-700">
      <p className="font-medium text-zinc-800 dark:text-zinc-100">{title}</p>
      {message ? <p className="mx-auto mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">{message}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-6 text-center dark:border-red-900 dark:bg-red-950/40">
      <p className="font-medium text-red-800 dark:text-red-200">Something went wrong</p>
      <p className="mt-1 text-sm text-red-700 dark:text-red-300">{message}</p>
      {onRetry ? (
        <button type="button" className={`${btnGhost} mt-4`} onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function NoWorkspaceState() {
  return (
    <EmptyState
      title="No workspace yet"
      message="Create or select a workspace in Settings to start capturing."
      action={
        <Link to="/settings" className={btnGhost}>
          Go to Settings
        </Link>
      }
    />
  );
}

export function VersionConflictBanner({
  current,
  message,
  onUseServer,
  onKeepMine,
  busy = false,
}: {
  current: Item;
  message?: string;
  onUseServer: () => void;
  onKeepMine?: () => void;
  busy?: boolean;
}) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-amber-500/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <p className="font-semibold">Changed elsewhere — your draft is preserved</p>
      <p className="mt-1">
        {message ??
          `The server now has version ${current.version}${current.title ? ` (“${current.title}”)` : ''}. Your local edits are kept in this browser and have not been lost.`}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {onKeepMine ? (
          <button type="button" className={btnGhost} onClick={onKeepMine} disabled={busy}>
            {busy ? 'Saving…' : 'Keep my draft and save'}
          </button>
        ) : null}
        <button type="button" className={btnGhost} onClick={onUseServer} disabled={busy}>
          Use server version
        </button>
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">{title}</h1>
        {description ? <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

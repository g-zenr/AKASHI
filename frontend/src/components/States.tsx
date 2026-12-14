import { ArrowLeft, X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Item } from '../api/types';
import { btnGhost } from './ui';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
    >
      <span className="sr-only">{label}</span>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-center gap-3 border-b border-zinc-200 px-3 py-2 last:border-b-0 dark:border-zinc-800" aria-hidden>
          <span className="h-3 w-40 max-w-full animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
          <span className="ml-auto h-3 w-16 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
        </div>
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
    <div className="rounded-lg border border-zinc-200 px-4 py-4 text-center dark:border-zinc-800">
      <p className="font-medium text-zinc-800 dark:text-zinc-100">{title}</p>
      {message ? <p className="mx-auto mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">{message}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-4 text-center dark:border-red-900 dark:bg-red-950/40">
      <p className="font-medium text-red-800 dark:text-red-200">Something went wrong</p>
      <p className="mt-1 text-sm text-red-700 dark:text-red-300">{message}</p>
      {onRetry ? (
        <button type="button" className={`${btnGhost} mt-3`} onClick={onRetry}>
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
      className="rounded-lg border border-amber-500/60 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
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
    <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h1 className="text-[20px] leading-6 font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">{title}</h1>
        {description ? <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Toolbar({ children, ariaLabel }: { children: ReactNode; ariaLabel?: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2" aria-label={ariaLabel}>
      {children}
    </div>
  );
}

export function ToolbarField({
  label,
  htmlFor,
  children,
  grow = false,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
  grow?: boolean;
}) {
  return (
    <div className={`flex min-w-0 basis-full items-center gap-2 ${grow ? 'min-[640px]:flex-1 min-[640px]:basis-0' : 'min-[640px]:basis-auto'}`}>
      <label htmlFor={htmlFor} className="shrink-0 text-sm whitespace-nowrap text-zinc-600 min-[640px]:max-[1279px]:sr-only min-[1280px]:not-sr-only min-[1280px]:whitespace-nowrap dark:text-zinc-300">
        {label}
      </label>
      <div className={`min-w-0 flex-1 ${grow ? '' : 'min-[640px]:flex-none'}`}>{children}</div>
    </div>
  );
}

export function Toast({
  message,
  onUndo,
  onDismiss,
  children,
}: {
  message: string | null;
  onUndo?: () => void;
  onDismiss?: () => void;
  children?: ReactNode;
}) {
  useEffect(() => {
    if (!message || !onDismiss) return;
    const t = window.setTimeout(onDismiss, onUndo ? 8000 : 6000);
    return () => window.clearTimeout(t);
  }, [message, onUndo, onDismiss]);

  if (!message) return null;
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(7.75rem+env(safe-area-inset-bottom))] z-50 flex justify-center md:inset-x-auto md:right-4 md:bottom-4 md:justify-end">
      <div className="pointer-events-auto flex w-full max-w-md items-center gap-2 rounded-lg bg-zinc-900 px-3 py-2 text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
        <p role="status" className="min-w-0 flex-1 text-sm">
          {message}
          {children}
        </p>
        {onUndo ? (
          <button
            type="button"
            onClick={() => {
              onUndo();
              onDismiss?.();
            }}
            className="shrink-0 rounded-md px-2 py-1 text-sm font-semibold text-amber-300 hover:underline dark:text-amber-700"
          >
            Undo
          </button>
        ) : null}
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className="shrink-0 rounded-md p-1 hover:bg-white/10 dark:hover:bg-black/10"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ListDetail({
  hasSelection,
  onBack,
  list,
  detail,
  backLabel = 'Back to list',
  heightClass = 'lg:h-[calc(100dvh-176px)]',
}: {
  hasSelection: boolean;
  onBack: () => void;
  list: ReactNode;
  detail: ReactNode;
  backLabel?: string;
  heightClass?: string;
}) {
  if (!hasSelection) {
    return <div className={`min-h-0 ${heightClass}`}>{list}</div>;
  }
  return (
    <div className={`grid gap-4 ${heightClass} lg:grid-cols-[minmax(320px,2fr)_3fr]`}>
      <div className="hidden min-h-0 lg:block">{list}</div>
      <div className="min-h-0">
        <button
          type="button"
          onClick={onBack}
          className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-zinc-700 hover:underline md:min-h-9 lg:hidden dark:text-zinc-200"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> {backLabel}
        </button>
        {detail}
      </div>
    </div>
  );
}

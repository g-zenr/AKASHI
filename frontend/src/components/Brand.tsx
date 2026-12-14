export function LogoMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="Akashi mark" focusable="false">
      <polygon points="32,11 52,47 12,47" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinejoin="round" />
      <polygon points="32,53 52,17 12,17" fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" opacity="0.45" />
      <circle cx="32" cy="32" r="5.5" fill="none" stroke="#d97706" strokeWidth="2.5" />
      <circle cx="32" cy="32" r="2" fill="#d97706" />
    </svg>
  );
}

export function BrandLockup({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark className={compact ? 'h-7 w-7 shrink-0' : 'h-9 w-9 shrink-0'} />
      <span className="flex flex-col leading-tight">
        <span className="text-sm font-bold tracking-[0.22em]">AKASHI</span>
        {!compact && <span className="text-xs text-zinc-500 dark:text-zinc-400">Everything worth remembering.</span>}
      </span>
    </span>
  );
}

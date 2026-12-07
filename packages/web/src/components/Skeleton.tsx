import type { ReactNode } from 'react';

/** Skeleton loading placeholders. Pulse is disabled for users who prefer reduced motion. */

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded-md bg-zinc-800 motion-safe:animate-pulse ${className}`} />;
}

/** Wrapper that announces the loading state once to screen readers. */
export function SkeletonRegion({ label = '불러오는 중', className = '', children, testId }: {
  label?: string;
  className?: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={className} data-testid={testId ?? 'skeleton'}>
      {children}
    </div>
  );
}

/** Stat card shaped like ops/common StatCard. */
export function SkeletonCard() {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 space-y-2">
      <Skeleton className="h-3 w-20" />
      <Skeleton className="h-6 w-16" />
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}

export function SkeletonTable({ rows = 4, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-0">
      <div className="flex gap-4 py-2 border-b border-zinc-800">
        {Array.from({ length: cols }, (_, i) => <Skeleton key={i} className={`h-3 ${i === 0 ? 'w-32' : 'w-16'}`} />)}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 py-2.5 border-b border-zinc-800/60">
          {Array.from({ length: cols }, (_, c) => (
            <div key={c} className={c === 0 ? 'w-32 space-y-1.5' : 'w-16'}>
              <Skeleton className="h-3.5 w-full" />
              {c === 0 && <Skeleton className="h-2.5 w-3/4" />}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Bordered list rows (dev server profiles, probes, issues). */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="rounded-xl border border-zinc-800 px-4 py-3 flex items-center gap-3">
          <Skeleton className="h-2 w-2 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-2.5 w-2/3" />
          </div>
          <Skeleton className="h-7 w-14" />
        </div>
      ))}
    </div>
  );
}

/** Plain text-line block (panels, popups). */
export function SkeletonLines({ lines = 4 }: { lines?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} className={`h-3.5 ${i === lines - 1 ? 'w-1/2' : 'w-full'}`} />)}
    </div>
  );
}

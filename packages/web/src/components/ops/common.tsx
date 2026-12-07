import type { ReactNode } from 'react';
import { barClass } from '../../lib/ops';

/** Tiny line chart (no chart library). Values 0..max. */
export function Sparkline({ values, max = 100, width = 160, height = 36, stroke = 'stroke-violet-400', label }: {
  values: (number | null)[];
  max?: number;
  width?: number;
  height?: number;
  stroke?: string;
  label: string;
}) {
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) {
    return <svg width={width} height={height} role="img" aria-label={`${label}: 기록 수집 중`} />;
  }
  const n = values.length - 1;
  const top = Math.max(max, ...pts.map((p) => p[1]));
  const d = pts.map(([i, v], k) => `${k === 0 ? 'M' : 'L'}${((i / n) * width).toFixed(1)},${(height - 2 - (v / top) * (height - 4)).toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="overflow-visible">
      <path d={d} fill="none" strokeWidth={1.5} className={stroke} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Horizontal usage bar. */
export function Meter({ pct, warn = 70, danger = 90, label }: { pct: number; warn?: number; danger?: number; label: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden" role="meter" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${barClass(v, warn, danger)}`} style={{ width: `${v}%` }} />
    </div>
  );
}

export function StatCard({ title, value, sub, children, testId, tone }: {
  title: string;
  value: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
  testId?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 space-y-2 min-w-0" data-testid={testId}>
      <div className="text-[12px] text-zinc-500">{title}</div>
      <div className={`text-[22px] leading-7 font-semibold tabular-nums ${tone ?? 'text-zinc-100'}`}>{value}</div>
      {sub && <div className="text-[12px] text-zinc-500 truncate">{sub}</div>}
      {children}
    </div>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="shrink-0 flex items-end gap-4 px-6 pt-6 pb-4 border-b border-zinc-800">
      <div className="flex-1 min-w-0">
        <h1 className="text-[18px] font-semibold text-zinc-100">{title}</h1>
        {sub && <div className="text-[13px] text-zinc-500 mt-0.5">{sub}</div>}
      </div>
      {actions}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-[13px] text-zinc-500 py-6 text-center">{children}</p>;
}

/** Small confirmation modal. */
export function ConfirmDialog({ title, children, confirmLabel, danger, busy, onConfirm, onCancel }: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-[460px] max-w-[calc(100vw-32px)] rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-[16px] font-semibold text-zinc-100">{title}</h2>
        <div className="text-[13px] text-zinc-300 space-y-2">{children}</div>
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="px-3 py-1.5 rounded-lg text-[13px] border border-zinc-700 text-zinc-300 hover:bg-zinc-800">취소</button>
          <button onClick={onConfirm} disabled={busy} className={`px-3 py-1.5 rounded-lg text-[13px] text-white disabled:opacity-50 ${danger ? 'bg-red-600 hover:bg-red-500' : 'bg-violet-600 hover:bg-violet-500'}`}>
            {busy ? '처리 중…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function StateDot({ state }: { state: string }) {
  const cls = state === 'running' || state === 'external' ?'bg-emerald-400' : state === 'starting' ? 'bg-amber-400 animate-pulse' : state === 'crashed' ? 'bg-red-400' : 'bg-zinc-600';
  return <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${cls}`} aria-hidden="true" />;
}

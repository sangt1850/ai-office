import { useEffect, type ReactNode } from 'react';
import { api } from '../../api/client';

export function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  try { const j = JSON.parse(m) as { error?: string }; if (j.error) return j.error; } catch { /* plain text */ }
  return m;
}

export function errCode(e: unknown): string | undefined {
  try { return (JSON.parse(e instanceof Error ? e.message : '') as { code?: string }).code; } catch { return undefined; }
}

export function post<T>(url: string, body: unknown): Promise<T> {
  return api<T>(url, { method: 'POST', body: JSON.stringify(body) });
}

/** Centered modal; Esc or a click on the backdrop closes it. */
export function Dialog({ title, onClose, children, width = 'max-w-5xl', testId }: { title: string; onClose: () => void; children: ReactNode; width?: string; testId?: string }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={title} data-testid={testId} className={`w-full ${width} max-h-[92vh] flex flex-col rounded-lg border border-zinc-700 bg-zinc-950 shadow-xl`}>
        <div className="flex items-center px-4 h-11 border-b border-zinc-800 shrink-0">
          <span className="font-medium text-zinc-100">{title}</span>
          <button onClick={onClose} aria-label="닫기" className="ml-auto text-zinc-400 hover:text-zinc-100 text-lg leading-none">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const btn = 'px-2.5 py-1 rounded text-[13px] disabled:opacity-40';
export const btnPrimary = `${btn} bg-blue-600 hover:bg-blue-500 text-white`;
export const btnPlain = `${btn} bg-zinc-700 hover:bg-zinc-600 text-zinc-100`;
export const inputCls = 'bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-[13px] text-zinc-100';

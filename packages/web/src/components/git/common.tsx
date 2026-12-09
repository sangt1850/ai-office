import { useEffect, type ReactNode } from 'react';
import { api } from '../../api/client';
import type { RepoState } from './types';

export function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  try { const j = JSON.parse(m) as { error?: string }; if (j.error) return j.error; } catch { /* plain text */ }
  return m;
}

export function errCode(e: unknown): string | undefined {
  try { return (JSON.parse(e instanceof Error ? e.message : '') as { code?: string }).code; } catch { return undefined; }
}

const REPO_CHANGED = 'aioffice:git-repo-changed';

/** Tell other Git views on this page that an action changed a repo (carries the action's fresh state). */
export function emitRepoChanged(repo: RepoState): void {
  window.dispatchEvent(new CustomEvent<RepoState>(REPO_CHANGED, { detail: repo }));
}

export function onRepoChanged(fn: (repo: RepoState) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<RepoState>).detail);
  window.addEventListener(REPO_CHANGED, h);
  return () => window.removeEventListener(REPO_CHANGED, h);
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
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-2 md:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={title} data-testid={testId} className={`w-full ${width} max-h-[96dvh] md:max-h-[92vh] flex flex-col rounded-xl border border-zinc-700 bg-zinc-950 shadow-xl`}>
        <div className="flex items-center gap-2 pl-4 md:pl-6 pr-4 h-14 border-b border-zinc-800 shrink-0">
          <span className="text-[17px] font-semibold text-zinc-100 truncate">{title}</span>
          <button onClick={onClose} aria-label="닫기" className="ml-auto btn btn-sm btn-icon text-zinc-400 hover:text-zinc-100 text-lg">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const btn = 'btn';
export const btnPrimary = 'btn btn-primary';
export const btnPlain = `${btn} bg-zinc-700 hover:bg-zinc-600 text-zinc-100`;
export const inputCls = 'field bg-zinc-900';

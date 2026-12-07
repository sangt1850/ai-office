import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { SessionSummary } from '@ai-office/shared';
import { relativeTime } from '../lib/format';

interface Props {
  projectId: string;
  onClose(): void;
  onResume(sessionId: string): void;
  onFocus(ptyId: string): void;
}

export function ResumeDialog({ projectId, onClose, onResume, onFocus }: Props) {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    api<SessionSummary[]>(`/api/projects/${projectId}/sessions`)
      .then((list) => { setSessions(list); setSelected(list[0]?.sessionId ?? null); })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [projectId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filtered = useMemo(() => {
    if (!sessions) return [];
    const q = query.trim().toLowerCase();
    return q ? sessions.filter((s) => `${s.title ?? ''} ${s.firstPrompt ?? ''}`.toLowerCase().includes(q)) : sessions;
  }, [sessions, query]);

  const pick = (s: SessionSummary) => {
    if (s.openIn) onFocus(s.openIn);
    else onResume(s.sessionId);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="resume-title" className="w-full max-w-[720px] bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 pt-5 pb-3 border-b border-zinc-800 space-y-3">
          <div>
            <h2 id="resume-title" className="text-[17px] font-semibold text-zinc-100">이전 세션 재개</h2>
            <p className="text-[13px] text-zinc-400 mt-1">고르면 새 터미널 탭에서 <code className="font-mono">claude --resume</code>으로 이어갑니다.</p>
          </div>
          <input
            aria-label="세션 검색"
            placeholder="제목·첫 메시지로 검색"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-[13px] text-zinc-100 outline-none focus:border-zinc-500"
          />
        </div>
        <ul className="max-h-[420px] overflow-y-auto p-2 space-y-1" aria-label="세션 목록">
          {error && <li role="alert" className="px-3 py-4 text-[13px] text-red-300">세션을 불러오지 못했습니다: {error}</li>}
          {!error && sessions === null && <li className="px-3 py-4 text-[13px] text-zinc-500">불러오는 중…</li>}
          {sessions && filtered.length === 0 && <li className="px-3 py-4 text-[13px] text-zinc-500">{sessions.length === 0 ? '이 프로젝트에서 실행한 세션이 없습니다' : '검색 결과가 없습니다'}</li>}
          {filtered.map((s) => {
            const isSel = s.sessionId === selected;
            return (
              <li key={s.sessionId}>
                <button
                  data-testid="resume-item"
                  onClick={() => setSelected(s.sessionId)}
                  onDoubleClick={() => pick(s)}
                  aria-pressed={isSel}
                  className={`w-full grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-left px-3.5 py-3 rounded-lg border transition-colors
                    ${isSel ? 'bg-slate-800 border-blue-500' : 'border-transparent hover:bg-zinc-800'}`}
                >
                  <span className="font-medium text-[14px] text-zinc-100 truncate" data-testid="resume-title">{s.title ?? s.firstPrompt ?? '(첫 메시지 없음)'}</span>
                  <span className="text-[12px] text-zinc-400">{relativeTime(s.updatedAt)}</span>
                  <span className="text-[12px] text-zinc-500 truncate">
                    {formatSize(s.sizeBytes)}{s.openIn ? ' · 열린 터미널에서 실행 중' : ''}
                    {s.title && s.firstPrompt && s.firstPrompt !== s.title ? ` · ${s.firstPrompt.split('\n')[0]!.slice(0, 80)}` : ''}
                  </span>
                  <span className="text-[12px] text-zinc-500 font-mono">{s.sessionId.slice(0, 8)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end gap-2 px-6 py-3 border-t border-zinc-800">
          <button onClick={onClose} className="px-4 py-2 rounded-lg border border-zinc-700 text-[13px] text-zinc-300 hover:bg-zinc-800">닫기</button>
          <button
            disabled={!selected}
            onClick={() => { const s = sessions?.find((x) => x.sessionId === selected); if (s) pick(s); }}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-[13px] text-white"
          >
            {sessions?.find((x) => x.sessionId === selected)?.openIn ? '열린 탭으로 이동' : '재개'}
          </button>
        </div>
      </div>
    </div>
  );
}

function formatSize(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

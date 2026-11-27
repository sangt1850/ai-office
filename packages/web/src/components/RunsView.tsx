import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { relativeTime } from '../lib/format';
import { apiError } from '../lib/harness';
import { useAppStore } from '../stores/app';

interface Stats {
  sessionId: string; firstPrompt: string | null; startedAt: string | null; endedAt: string | null; durationMs: number; models: string[]; turns: number;
  tokens: { input: number; cacheRead: number; cacheWrite: number; output: number; total: number };
  toolCalls: number; toolErrors: number; denials: number; compactions: number; apiErrors: number; gateBlocks: number; subagentCalls: number; subagentFiles: number;
  tools: Record<string, number>; filesRead: Array<{ path: string; count: number }>;
}
interface Summary extends Stats { updatedAt: string; sizeBytes: number; openIn: string | null }
interface Overview { sessions: Summary[]; week: { sessions: number; tokens: number; toolCalls: number; toolErrors: number; errorRate: number; denials: number; compactions: number; permissionPrompts: number } }
interface Item { kind: 'prompt' | 'text' | 'tool' | 'compact' | 'api_error' | 'turn_end' | 'gate' | 'hook_error'; at: string | null; text: string; tool?: string; toolUseId?: string; isError?: boolean; denial?: string | null; durationMs?: number | null; subagent?: boolean; result?: string }
interface Detail { stats: Stats; timeline: Item[]; truncated: boolean }
interface ToolDetail { name: string; input: string; result: string; isError: boolean; denial: string | null }

export function formatTokens(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}초`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
const DENIAL: Record<string, string> = { 'permission-rule': '권한 규칙으로 거부', interrupted: '사용자가 거부' };

export function RunsView({ projectId }: { projectId: string }) {
  const [ov, setOv] = useState<Overview | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [filter, setFilter] = useState<'all' | 'tool' | 'error'>('all');
  const [tool, setTool] = useState<{ id: string; d: ToolDetail | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const focus = useAppStore((s) => s.runsFocus);
  const load = () => {
    setLoading(true);
    api<Overview>(`/api/projects/${projectId}/runs`).then((o) => {
      setOv(o);
      const f = useAppStore.getState().runsFocus;
      setSel((s) => (f && o.sessions.some((x) => x.sessionId === f) ? f : s ?? o.sessions[0]?.sessionId ?? null));
      setError(null);
    })
      .catch((e) => setError(apiError(e).message)).finally(() => setLoading(false));
  };
  useEffect(load, [projectId, focus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!sel) return;
    setDetail(null);
    setTool(null);
    api<Detail>(`/api/projects/${projectId}/runs/${sel}`).then(setDetail).catch((e) => setError(apiError(e).message));
  }, [projectId, sel]);

  function openTool(id: string) {
    setTool({ id, d: null });
    api<ToolDetail>(`/api/projects/${projectId}/runs/${sel}/tool/${id}`).then((d) => setTool({ id, d })).catch((e) => setError(apiError(e).message));
  }

  const items = useMemo(() => (detail?.timeline ?? []).filter((i) => i.kind !== 'text' || filter === 'all').filter((i) => filter === 'all' || (filter === 'tool' ? i.kind === 'tool' : (i.isError || i.kind === 'api_error' || i.kind === 'gate' || i.kind === 'hook_error'))), [detail, filter]);

  // time bar: segments for tool calls positioned by start time
  const bar = useMemo(() => {
    const s = detail?.stats;
    if (!s?.startedAt || !s.endedAt || !detail) return [];
    const t0 = new Date(s.startedAt).getTime();
    const span = Math.max(1, new Date(s.endedAt).getTime() - t0);
    return detail.timeline.filter((i) => i.kind === 'tool' && i.at).map((i) => ({
      left: ((new Date(i.at!).getTime() - t0) / span) * 100,
      width: Math.max(0.4, ((i.durationMs ?? 0) / span) * 100),
      cls: i.isError ? 'bg-amber-500' : i.subagent ? 'bg-violet-500' : 'bg-blue-500',
      title: `${i.text}${i.durationMs ? ` · ${formatDuration(i.durationMs)}` : ''}`,
    }));
  }, [detail]);

  return (
    <div className="flex h-full min-h-0 bg-zinc-900">
      <section aria-label="세션 목록" className="w-[320px] shrink-0 border-r border-zinc-800 p-3 overflow-y-auto space-y-2">
        <div className="flex items-center px-1">
          <h2 className="text-[16px] font-semibold text-zinc-100 flex-1">실행기록</h2>
          <button onClick={load} disabled={loading} className="text-[12px] text-zinc-400 hover:text-zinc-100 disabled:opacity-40">{loading ? '불러오는 중…' : '새로고침'}</button>
        </div>
        {ov && (
          <div className="grid grid-cols-2 gap-2" data-testid="runs-week">
            <Stat label="이번 주 토큰" value={formatTokens(ov.week.tokens)} />
            <Stat label="도구 오류율" value={`${(ov.week.errorRate * 100).toFixed(1)}%`} warn={ov.week.errorRate > 0.1} />
            <Stat label="권한 거부" value={String(ov.week.denials)} />
            <Stat label="압축" value={String(ov.week.compactions)} />
          </div>
        )}
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[12px] text-red-200">{error}</div>}
        {ov?.sessions.length === 0 && <p className="px-1 text-[13px] text-zinc-500">최근 30일 동안 이 프로젝트에서 실행한 세션이 없습니다.</p>}
        {ov?.sessions.map((s) => (
          <button key={s.sessionId} data-testid="run-item" onClick={() => setSel(s.sessionId)} aria-pressed={sel === s.sessionId}
            className={`w-full text-left px-3 py-2.5 rounded-lg border flex flex-col gap-1 ${sel === s.sessionId ? 'bg-slate-800 border-blue-500' : 'border-transparent hover:bg-zinc-800/60'}`}>
            <span className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-zinc-100 truncate flex-1">{s.firstPrompt ?? '(첫 메시지 없음)'}</span>
              {s.openIn && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" title="열린 터미널에서 실행 중" />}
            </span>
            <span className="text-[12px] text-zinc-400">{relativeTime(s.updatedAt)} · {formatDuration(s.durationMs)} · 도구 {s.toolCalls}{s.toolErrors ? ` · 오류 ${s.toolErrors}` : ''}</span>
          </button>
        ))}
      </section>

      <main className="flex-1 min-w-0 flex flex-col min-h-0">
        {detail && (
          <>
            <div className="px-5 py-3.5 border-b border-zinc-800 space-y-2.5">
              <div className="flex items-baseline gap-3 flex-wrap">
                <h3 className="text-[16px] font-semibold text-zinc-100" data-testid="run-title">{detail.stats.firstPrompt ?? '(첫 메시지 없음)'}</h3>
                <span className="text-[12px] text-zinc-400" data-testid="run-summary">
                  토큰 {formatTokens(detail.stats.tokens.total)} · 턴 {detail.stats.turns} · 서브에이전트 {detail.stats.subagentCalls}
                  {detail.stats.compactions ? ` · 압축 ${detail.stats.compactions}` : ''}
                  {detail.stats.filesRead[0] ? ` · 많이 읽은 파일: ${detail.stats.filesRead[0].path.split('/').pop()} (${detail.stats.filesRead[0].count}회)` : ''}
                </span>
              </div>
              <div aria-label="시간 막대" className="relative h-3.5 rounded bg-zinc-800 overflow-hidden">
                {bar.map((b, i) => <span key={i} title={b.title} className={`absolute top-0 bottom-0 ${b.cls}`} style={{ left: `${b.left}%`, width: `${b.width}%` }} />)}
              </div>
              <div className="flex gap-4 text-[12px] text-zinc-400 flex-wrap items-center">
                <span><span className="inline-block w-2 h-2 rounded-sm bg-blue-500" /> 도구</span>
                <span><span className="inline-block w-2 h-2 rounded-sm bg-violet-500" /> 서브에이전트</span>
                <span><span className="inline-block w-2 h-2 rounded-sm bg-amber-500" /> 오류·거부</span>
                <div role="group" aria-label="필터" className="ml-auto flex border border-zinc-700 rounded-md overflow-hidden">
                  {(['all', 'tool', 'error'] as const).map((f) => (
                    <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)} className={`px-2.5 py-0.5 ${filter === f ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400'}`}>{f === 'all' ? '전체' : f === 'tool' ? '도구' : '오류'}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex flex-1 min-h-0">
              <ol className="flex-1 min-w-0 overflow-y-auto p-3 space-y-0.5 text-[13px]" data-testid="run-timeline">
                {items.map((i, idx) => (
                  <li key={idx}>
                    {i.kind === 'tool' ? (
                      <button onClick={() => i.toolUseId && openTool(i.toolUseId)} data-testid="run-tool"
                        className={`w-full text-left flex gap-2.5 px-2.5 py-1.5 rounded-md ${tool?.id === i.toolUseId ? 'bg-slate-800 ring-1 ring-blue-500' : 'hover:bg-zinc-800/60'}`}>
                        <span className="text-zinc-500 w-[64px] shrink-0">{time(i.at)}</span>
                        <span className={`font-mono flex-1 min-w-0 truncate ${i.subagent ? 'text-violet-300' : 'text-zinc-200'}`}>{i.text}</span>
                        {i.denial ? <span className="text-red-300 shrink-0">{DENIAL[i.denial] ?? '거부'}</span>
                          : i.isError ? <span className="text-amber-300 shrink-0">오류</span>
                            : i.durationMs ? <span className="text-zinc-500 shrink-0">{formatDuration(i.durationMs)}</span> : null}
                      </button>
                    ) : (
                      <div className={`flex gap-2.5 px-2.5 py-1.5 ${i.kind === 'prompt' ? 'text-zinc-100 font-medium' : i.kind === 'text' ? 'text-zinc-400' : i.kind === 'api_error' || i.kind === 'hook_error' ? 'text-red-300' : 'text-zinc-500'}`}>
                        <span className="text-zinc-500 w-[64px] shrink-0 font-normal">{time(i.at)}</span>
                        <span className="flex-1 min-w-0 whitespace-pre-wrap break-words">
                          {i.kind === 'prompt' ? `사용자: ${i.text}` : i.kind === 'turn_end' ? `턴 종료${i.durationMs ? ` · ${formatDuration(i.durationMs)}` : ''}` : i.text}
                        </span>
                      </div>
                    )}
                  </li>
                ))}
                {detail.truncated && <li className="px-2.5 py-2 text-[12px] text-zinc-500">처음 3,000개 항목만 표시합니다.</li>}
                {items.length === 0 && <li className="px-2.5 py-2 text-zinc-500">표시할 항목이 없습니다.</li>}
              </ol>
              {tool && (
                <aside aria-label="도구 상세" className="w-[380px] shrink-0 border-l border-zinc-800 p-4 overflow-y-auto space-y-2.5 text-[13px]" data-testid="run-tool-detail">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-zinc-100 flex-1">{tool.d?.name ?? '불러오는 중…'}</span>
                    <button aria-label="도구 상세 닫기" onClick={() => setTool(null)} className="text-zinc-400 hover:text-zinc-100">×</button>
                  </div>
                  {tool.d && (
                    <>
                      <div className="text-[12px] text-zinc-500">INPUT</div>
                      <pre className="m-0 p-2.5 bg-[#0c0c0e] rounded-lg font-mono text-[12px] whitespace-pre-wrap break-all text-zinc-300">{tool.d.input}</pre>
                      <div className="text-[12px] text-zinc-500">RESULT{tool.d.denial ? ` · ${DENIAL[tool.d.denial] ?? tool.d.denial}` : tool.d.isError ? ' · 오류' : ''}</div>
                      <pre className={`m-0 p-2.5 rounded-lg font-mono text-[12px] whitespace-pre-wrap break-all ${tool.d.isError ? 'bg-amber-950/40 text-amber-100' : 'bg-[#0c0c0e] text-zinc-300'}`}>{tool.d.result || '(결과 없음)'}</pre>
                    </>
                  )}
                </aside>
              )}
            </div>
          </>
        )}
        {!detail && sel && !error && <div className="p-6 text-[13px] text-zinc-500">세션 분석 중…</div>}
        {!sel && ov && <div className="p-6 text-[13px] text-zinc-500">세션을 고르세요.</div>}
      </main>
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="bg-zinc-950/60 border border-zinc-800 rounded-lg px-2.5 py-2">
      <div className="text-[11px] text-zinc-500">{label}</div>
      <div className={`text-[16px] font-bold ${warn ? 'text-amber-300' : 'text-zinc-100'}`}>{value}</div>
    </div>
  );
}

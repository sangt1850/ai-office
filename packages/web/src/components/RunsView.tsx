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
  // phone only: session list or session detail (md and up show both side by side)
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>('list');

  const focus = useAppStore((s) => s.runsFocus);
  const setCurrentView = useAppStore((s) => s.setCurrentView);
  const [marked, setMarked] = useState<string | null>(null);

  /** "이 장면을 규칙으로": the user picks a moment worth a harness rule; it becomes an open proposal */
  async function markScene(text: string, at: string | null, toolUseId: string | null) {
    if (!sel) return;
    try {
      await api('/api/ratchet/manual', { method: 'POST', body: JSON.stringify({ projectId, sessionId: sel, at, text: text.slice(0, 5000), toolUseId }) });
      setMarked('제안함에 넣었습니다. 제안함에서 규칙을 쓰거나 터미널에서 고칠 수 있습니다.');
    } catch (e) { setError(apiError(e).message); }
  }
  /** a prompt with what Claude did right before it (corrections make sense only with that) */
  function sceneOf(idx: number): string {
    const tl = detail?.timeline ?? [];
    const item = items[idx]!;
    const at = tl.indexOf(item);
    const before = at > 0 ? tl.slice(Math.max(0, at - 3), at).filter((x) => x.kind === 'tool' || x.kind === 'text').map((x) => `직전: ${x.text.slice(0, 200)}`) : [];
    return [...before, `사용자: ${item.text}`].join('\n');
  }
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
    <div className="flex flex-col md:flex-row h-full min-h-0 bg-zinc-900">
      <section aria-label="세션 목록" className={`${phonePane === 'detail' ? 'hidden md:block' : 'block'} flex-1 min-h-0 md:flex-none w-full md:w-[320px] shrink-0 md:border-r border-zinc-800 p-3 overflow-y-auto space-y-2`}>
        <div className="flex items-center h-8 px-1">
          <h2 className="text-[17px] font-semibold text-zinc-100 flex-1">실행기록</h2>
          <button onClick={load} disabled={loading} className="btn btn-sm -mr-1 text-zinc-400 hover:text-zinc-100">{loading ? '불러오는 중…' : '새로고침'}</button>
        </div>
        {ov && (
          <div className="grid grid-cols-2 gap-2" data-testid="runs-week">
            <Stat label="이번 주 토큰" value={formatTokens(ov.week.tokens)} />
            <Stat label="도구 오류율" value={`${(ov.week.errorRate * 100).toFixed(1)}%`} warn={ov.week.errorRate > 0.1} />
            <Stat label="권한 거부" value={String(ov.week.denials)} />
            <Stat label="압축" value={String(ov.week.compactions)} />
          </div>
        )}
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{error}</div>}
        {ov?.sessions.length === 0 && <p className="px-1 text-[14px] text-zinc-400">최근 30일 동안 이 프로젝트에서 실행한 세션이 없습니다.</p>}
        {ov?.sessions.map((s) => (
          <button key={s.sessionId} data-testid="run-item" onClick={() => { setSel(s.sessionId); setPhonePane('detail'); }} aria-pressed={sel === s.sessionId}
            className={`w-full text-left px-3 py-2.5 rounded-md border flex flex-col gap-1 ${sel === s.sessionId ? 'bg-slate-800 border-blue-500' : 'border-transparent hover:bg-zinc-800/60'}`}>
            <span className="flex items-center gap-2">
              <span className="text-[14px] font-medium text-zinc-100 truncate flex-1">{s.firstPrompt ?? '(첫 메시지 없음)'}</span>
              {s.openIn && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" title="열린 터미널에서 실행 중" />}
            </span>
            <span className="text-[13px] text-zinc-400">{relativeTime(s.updatedAt)} · {formatDuration(s.durationMs)} · 도구 {s.toolCalls}{s.toolErrors ? ` · 오류 ${s.toolErrors}` : ''}</span>
          </button>
        ))}
      </section>

      <main className={`${phonePane === 'detail' ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 flex-col min-h-0`}>
        <div className="md:hidden flex items-center px-2 h-11 border-b border-zinc-800 shrink-0">
          <button className="btn btn-sm btn-ghost" onClick={() => setPhonePane('list')}>← 목록</button>
        </div>
        {detail && (
          <>
            <div className="px-4 md:px-6 py-4 border-b border-zinc-800 space-y-3">
              <div className="flex items-baseline gap-3 flex-wrap">
                <h3 className="text-[17px] font-semibold text-zinc-100 min-w-0 break-words" data-testid="run-title">{detail.stats.firstPrompt ?? '(첫 메시지 없음)'}</h3>
                <span className="text-[13px] text-zinc-400" data-testid="run-summary">
                  토큰 {formatTokens(detail.stats.tokens.total)} · 턴 {detail.stats.turns} · 서브에이전트 {detail.stats.subagentCalls}
                  {detail.stats.compactions ? ` · 압축 ${detail.stats.compactions}` : ''}
                  {detail.stats.filesRead[0] ? ` · 많이 읽은 파일: ${detail.stats.filesRead[0].path.split('/').pop()} (${detail.stats.filesRead[0].count}회)` : ''}
                </span>
              </div>
              <div aria-label="시간 막대" className="relative h-3.5 rounded bg-zinc-800 overflow-hidden">
                {bar.map((b, i) => <span key={i} title={b.title} className={`absolute top-0 bottom-0 ${b.cls}`} style={{ left: `${b.left}%`, width: `${b.width}%` }} />)}
              </div>
              <div className="flex gap-4 text-[13px] text-zinc-400 flex-wrap items-center">
                <span><span className="inline-block w-2 h-2 rounded-sm bg-blue-500" /> 도구</span>
                <span><span className="inline-block w-2 h-2 rounded-sm bg-violet-500" /> 서브에이전트</span>
                <span><span className="inline-block w-2 h-2 rounded-sm bg-amber-500" /> 오류·거부</span>
                <div role="group" aria-label="필터" className="ml-auto segmented">
                  {(['all', 'tool', 'error'] as const).map((f) => (
                    <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)} className={filter === f ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400'}>{f === 'all' ? '전체' : f === 'tool' ? '도구' : '오류'}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="relative flex flex-1 min-h-0">
              <ol className="flex-1 min-w-0 overflow-y-auto p-3 space-y-0.5 text-[14px]" data-testid="run-timeline">
                {marked && (
                  <li role="status" className="flex items-center gap-3 px-3 py-2 mb-1 rounded-lg bg-emerald-950 border border-emerald-800 text-[14px] text-emerald-100">
                    <span className="flex-1">{marked}</span>
                    <button className="text-blue-300 hover:text-blue-200" onClick={() => setCurrentView('proposals')}>제안함 보기</button>
                    <button aria-label="알림 닫기" className="text-zinc-400 hover:text-zinc-100" onClick={() => setMarked(null)}>×</button>
                  </li>
                )}
                {items.map((i, idx) => (
                  <li key={idx}>
                    {i.kind === 'tool' ? (
                      <button onClick={() => i.toolUseId && openTool(i.toolUseId)} data-testid="run-tool"
                        className={`w-full text-left flex gap-2.5 px-2.5 py-1.5 rounded-md ${tool?.id === i.toolUseId ? 'bg-slate-800 ring-1 ring-blue-500' : 'hover:bg-zinc-800/60'}`}>
                        <span className="text-zinc-400 w-[64px] shrink-0">{time(i.at)}</span>
                        <span className={`font-mono flex-1 min-w-0 truncate ${i.subagent ? 'text-violet-300' : 'text-zinc-200'}`}>{i.text}</span>
                        {i.denial ? <span className="text-red-300 shrink-0">{DENIAL[i.denial] ?? '거부'}</span>
                          : i.isError ? <span className="text-amber-300 shrink-0">오류</span>
                            : i.durationMs ? <span className="text-zinc-400 shrink-0">{formatDuration(i.durationMs)}</span> : null}
                      </button>
                    ) : (
                      <div className={`group flex gap-2.5 px-2.5 py-1.5 ${i.kind === 'prompt' ? 'text-zinc-100 font-medium' : i.kind === 'text' ? 'text-zinc-400' : i.kind === 'api_error' || i.kind === 'hook_error' ? 'text-red-300' : 'text-zinc-400'}`}>
                        <span className="text-zinc-400 w-[64px] shrink-0 font-normal">{time(i.at)}</span>
                        <span className="flex-1 min-w-0 whitespace-pre-wrap break-words">
                          {i.kind === 'prompt' ? `사용자: ${i.text}` : i.kind === 'turn_end' ? `턴 종료${i.durationMs ? ` · ${formatDuration(i.durationMs)}` : ''}` : i.text}
                        </span>
                        {(i.kind === 'prompt' || i.kind === 'hook_error' || i.kind === 'gate') && (
                          <button onClick={() => void markScene(i.kind === 'prompt' ? sceneOf(idx) : i.text, i.at, null)} data-testid="run-mark"
                            className="shrink-0 self-start text-[13px] font-normal text-blue-300 hover:text-blue-200 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100">규칙으로</button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
                {detail.truncated && <li className="px-2.5 py-2 text-[13px] text-zinc-400">처음 3,000개 항목만 표시합니다.</li>}
                {items.length === 0 && <li className="px-2.5 py-2 text-zinc-400">표시할 항목이 없습니다.</li>}
              </ol>
              {tool && (
                <aside aria-label="도구 상세" className="absolute inset-0 z-10 bg-zinc-900 lg:static lg:z-auto lg:bg-transparent w-full lg:w-[380px] shrink-0 lg:border-l border-zinc-800 p-4 overflow-y-auto space-y-3 text-[14px]" data-testid="run-tool-detail">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-zinc-100 flex-1">{tool.d?.name ?? '불러오는 중…'}</span>
                    <button aria-label="도구 상세 닫기" onClick={() => setTool(null)} className="-mr-1.5 btn btn-sm btn-icon text-zinc-400 hover:text-zinc-100 text-[17px]">×</button>
                  </div>
                  {tool.d && (
                    <>
                      <div className="text-[13px] text-zinc-400">INPUT</div>
                      <pre className="m-0 p-3 bg-sunken rounded-lg font-mono text-[13px] whitespace-pre-wrap break-all text-zinc-300">{tool.d.input}</pre>
                      <div className="text-[13px] text-zinc-400">RESULT{tool.d.denial ? ` · ${DENIAL[tool.d.denial] ?? tool.d.denial}` : tool.d.isError ? ' · 오류' : ''}</div>
                      <pre className={`m-0 p-3 rounded-lg font-mono text-[13px] whitespace-pre-wrap break-all ${tool.d.isError ? 'bg-amber-950/40 text-amber-100' : 'bg-sunken text-zinc-300'}`}>{tool.d.result || '(결과 없음)'}</pre>
                      <button className="btn btn-sm btn-default" data-testid="run-tool-mark"
                        onClick={() => tool.d && void markScene(`${tool.d.name} ${tool.d.input.slice(0, 600)} → ${(tool.d.result || '').split('\n').slice(0, 3).join(' ').slice(0, 300)}`, null, tool.id)}>이 장면을 규칙으로</button>
                    </>
                  )}
                </aside>
              )}
            </div>
          </>
        )}
        {!detail && sel && !error && <div className="px-4 md:px-6 py-5 text-[14px] text-zinc-400">세션 분석 중…</div>}
        {!sel && ov && <div className="px-4 md:px-6 py-5 text-[14px] text-zinc-400">세션을 고르세요.</div>}
      </main>
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="bg-zinc-950/60 border border-zinc-800 rounded-lg px-3 py-2.5">
      <div className="text-[12px] font-medium text-zinc-400">{label}</div>
      <div className={`mt-0.5 text-[17px] font-semibold tabular-nums ${warn ? 'text-amber-300' : 'text-zinc-100'}`}>{value}</div>
    </div>
  );
}

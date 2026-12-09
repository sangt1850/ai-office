import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../../api/client';
import { onWsMessage } from '../../lib/ws';
import { apiError } from '../../lib/harness';
import { relativeTime } from '../../lib/format';
import { formatBytes } from '../../lib/ops';
import { useAppStore } from '../../stores/app';
import { Banner } from '../Banner';
import { Skeleton, SkeletonLines, SkeletonList, SkeletonRegion } from '../Skeleton';
import { ConfirmDialog, Empty, PageHeader, Sparkline } from './common';

type IssueKind = 'app' | 'sql' | 'startup' | 'other';
type IssueStatus = 'open' | 'resolved' | 'ignored';
interface Issue {
  id: number; projectId: string; kind: IssueKind; fingerprint: string; title: string; culprit: string | null; status: IssueStatus;
  count: number; firstSeen: number; lastSeen: number; regressed: boolean; resolvedAt: number | null; lastSource: string | null;
}
interface IssueEvent { id: number; at: number; source: string | null; text: string; sql: string | null }
interface LogSource { id: string; projectId: string; path: string; kind: 'error' | 'app' | 'jdbc'; enabled: boolean; offset: number; size: number | null; lastReadAt: string | null; error: string | null }
interface SourceSuggestion { path: string; rel: string; kind: 'error' | 'app' | 'jdbc'; size: number; modified: number }
interface Preview { context: string; excluded: string[]; readDirs: string[] }
interface ChatMessage { id: number; role: 'user' | 'assistant'; text: string; at: string }

const KIND_LABEL: Record<IssueKind, string> = { app: '애플리케이션', sql: 'SQL·DB', startup: '시작 실패', other: '기타' };
const KIND_CLASS: Record<IssueKind, string> = { app: 'bg-violet-950 text-violet-200', sql: 'bg-sky-950 text-sky-200', startup: 'bg-red-950 text-red-200', other: 'bg-zinc-800 text-zinc-300' };
const STATUS_LABEL: Record<IssueStatus, string> = { open: '열림', resolved: '해결', ignored: '무시' };
const SOURCE_KIND_LABEL = { error: '에러 전용', app: '일반 로그', jdbc: 'SQL 로그' } as const;
const BANNER_KEY = 'aio.issues.bannerClosed';

function readBannerClosed(): boolean {
  try { return localStorage.getItem(BANNER_KEY) === '1'; } catch { return false; }
}

export function IssuesView() {
  const focus = useAppStore((s) => s.issuesFocus);
  const [projects, setProjects] = useState<Project[]>([]);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [kind, setKind] = useState<IssueKind | null>(null);
  const [status, setStatus] = useState<IssueStatus>('open');
  const [projectId, setProjectId] = useState<string>(focus?.projectId ?? '');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<number | null>(focus?.issueId ?? null);
  // Phone only: which pane is visible (md and up shows both side by side)
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>(focus?.issueId ? 'detail' : 'list');
  const [showSources, setShowSources] = useState(false);
  const [bannerClosed, setBannerClosed] = useState(readBannerClosed);

  useEffect(() => {
    if (focus) {
      if (focus.projectId) setProjectId(focus.projectId);
      if (focus.issueId) { setSelected(focus.issueId); setStatus('open'); setPhonePane('detail'); }
      useAppStore.setState({ issuesFocus: null });
    }
  }, [focus]);

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (kind) params.set('kind', kind);
    params.set('status', status);
    if (q.trim()) params.set('q', q.trim());
    api<{ issues: Issue[] }>(`/api/ops/issues?${params.toString()}`).then((r) => setIssues(r.issues)).catch(() => setIssues([]));
  }, [projectId, kind, status, q]);

  useEffect(() => {
    load();
    return onWsMessage((m) => { if (m.type === 'ops.issues') load(); });
  }, [load]);

  useEffect(() => {
    api<Project[]>('/api/projects').then(setProjects).catch(() => {});
  }, []);

  const names = useMemo(() => Object.fromEntries(projects.map((p) => [p.id, p.name])), [projects]);

  function closeBanner() {
    setBannerClosed(true);
    try { localStorage.setItem(BANNER_KEY, '1'); } catch { /* ignore */ }
  }

  return (
    <div className="flex-1 h-full flex flex-col bg-zinc-900 overflow-hidden" data-testid="issues-view">
      {!bannerClosed && (
        <Banner tone="warn" testId="issues-banner" onClose={closeBanner}>
          <b>주의:</b> 로그에는 고객 정보가 들어 있을 수 있습니다. 앱은 저장할 때 이메일·전화번호·주민/카드/사업자번호 형태·토큰·비밀번호 값을 가리고, 조회 결과 표는 저장하지 않습니다.
          "Claude에게 보여주기"를 누르면 보낼 내용을 먼저 보여 주며, 확인한 내용만 Anthropic으로 전송됩니다(SQL 값은 기본으로 가림). Claude는 프로젝트를 읽기만 하고 코드를 고치지 않습니다.
        </Banner>
      )}
      <PageHeader title="오류 이슈" sub="프로젝트 로그와 개발 서버 출력의 오류를 같은 것끼리 묶어 보여줍니다"
        actions={(
          <div className="flex gap-2">
            {bannerClosed && <button onClick={() => { setBannerClosed(false); try { localStorage.removeItem(BANNER_KEY); } catch { /* ignore */ } }} className="btn text-zinc-400 hover:text-zinc-200">주의사항</button>}
            <button onClick={() => setShowSources(!showSources)} aria-pressed={showSources} className="btn border border-zinc-700 text-zinc-300 hover:bg-zinc-800">로그 출처 관리</button>
          </div>
        )} />
      {showSources && <SourcesPanel projects={projects} initialProject={projectId || projects[0]?.id || ''} />}
      <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-4 md:px-6 py-3 border-b border-zinc-800">
        {([null, 'app', 'sql', 'startup', 'other'] as const).map((k) => (
          <Chip key={k ?? 'all'} active={kind === k} onClick={() => setKind(k)}>{k ? KIND_LABEL[k] : '전체'}</Chip>
        ))}
        <span className="mx-2 h-4 border-l border-zinc-800" />
        {(['open', 'resolved', 'ignored'] as const).map((s) => (
          <Chip key={s} active={status === s} onClick={() => setStatus(s)}>{STATUS_LABEL[s]}</Chip>
        ))}
        <select aria-label="프로젝트 필터" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="field field-sm ml-2">
          <option value="">모든 프로젝트</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input aria-label="이슈 검색" placeholder="제목·위치 검색" value={q} onChange={(e) => setQ(e.target.value)} className="field field-sm w-full md:w-56" />
      </div>
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        <div className={`${phonePane === 'detail' ? 'hidden md:block' : 'flex-1 md:flex-none'} min-h-0 w-full md:w-[44%] md:min-w-[360px] md:border-r border-zinc-800 overflow-y-auto`}>
          {!issues ? <SkeletonRegion label="오류 이슈를 불러오는 중"><SkeletonList rows={4} /></SkeletonRegion> : issues.length === 0 ? (
            <Empty>{status === 'open' ? '열린 이슈가 없습니다. 로그 출처를 등록하면 새 오류가 여기에 모입니다.' : '이슈가 없습니다'}</Empty>
          ) : (
            <ul data-testid="issue-list">
              {issues.map((i) => {
                const isNew = Date.now() - i.firstSeen < 86400_000;
                return (
                  <li key={i.id}>
                    <button onClick={() => { setSelected(i.id); setPhonePane('detail'); }} aria-current={selected === i.id ? 'true' : undefined} data-testid="issue-row"
                      className={`w-full text-left px-4 py-3 space-y-1 border-b border-zinc-800/70 ${selected === i.id ? 'bg-zinc-800/70' : 'hover:bg-zinc-800/30'}`}>
                      <div className="flex items-center gap-2">
                        <span className={`badge ${KIND_CLASS[i.kind]}`}>{KIND_LABEL[i.kind]}</span>
                        {i.regressed && i.status === 'open' && <span className="badge bg-red-900 text-red-100">재발</span>}
                        {isNew && !i.regressed && i.status === 'open' && <span className="badge bg-emerald-900 text-emerald-100">새 오류</span>}
                        <span className="text-[13px] text-zinc-400 truncate">{names[i.projectId] ?? ''}</span>
                        <span className="ml-auto text-[13px] tabular-nums text-zinc-300">{i.count}회</span>
                      </div>
                      <div className="text-[14px] text-zinc-100 truncate" title={i.title}>{i.title}</div>
                      <div className="text-[12px] text-zinc-400 truncate">{i.culprit ?? i.lastSource ?? ''} · 마지막 {relativeTime(new Date(i.lastSeen).toISOString())}</div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className={`${phonePane === 'list' ? 'hidden md:block' : 'flex flex-col md:block'} flex-1 min-w-0 min-h-0 overflow-hidden`}>
          <div className="md:hidden shrink-0 px-2 py-1.5 border-b border-zinc-800">
            <button onClick={() => setPhonePane('list')} className="btn btn-sm btn-ghost">← 목록</button>
          </div>
          <div className="flex-1 min-h-0 md:h-full">
            {selected ? <IssueDetail key={selected} id={selected} projectName={(id) => names[id] ?? ''} onChanged={load} /> : <Empty>왼쪽에서 이슈를 고르세요</Empty>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Chip({ children, active, onClick }: { children: React.ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`btn btn-sm font-normal ${active ? 'bg-zinc-700 text-zinc-100' : 'border border-zinc-800 text-zinc-400 hover:bg-zinc-800'}`}>
      {children}
    </button>
  );
}

// ── detail ──

function IssueDetail({ id, projectName, onChanged }: { id: number; projectName: (id: string) => string; onChanged: () => void }) {
  const [data, setData] = useState<{ issue: Issue; events: IssueEvent[]; hourly: number[] } | null>(null);
  const [sample, setSample] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState(false);
  const [terminalAsk, setTerminalAsk] = useState(false);
  const [copied, setCopied] = useState(false);
  const openTerminal = useAppStore((s) => s.openTerminal);

  const load = useCallback(() => {
    api<{ issue: Issue; events: IssueEvent[]; hourly: number[] }>(`/api/ops/issues/${id}`).then(setData).catch((e) => setError(apiError(e).message));
  }, [id]);
  useEffect(() => {
    load();
    return onWsMessage((m) => { if (m.type === 'ops.issues') load(); });
  }, [load]);

  async function setStatus(status: IssueStatus) {
    try { await api(`/api/ops/issues/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); load(); onChanged(); }
    catch (e) { setError(apiError(e).message); }
  }

  async function newTerminal() {
    try {
      const r = await api<{ terminal: { ptyId: string } | null; projectId: string }>(`/api/ops/issues/${id}/terminal`, { method: 'POST', body: JSON.stringify({ maskLiterals: true, open: true }) });
      setTerminalAsk(false);
      if (r.terminal) openTerminal(r.projectId, r.terminal.ptyId);
    } catch (e) { setError(apiError(e).message); setTerminalAsk(false); }
  }

  async function copyPrompt() {
    try {
      const r = await api<{ full: string }>(`/api/ops/issues/${id}/terminal`, { method: 'POST', body: JSON.stringify({ maskLiterals: true, open: false }) });
      await navigator.clipboard.writeText(r.full);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) { setError(apiError(e).message); }
  }

  if (!data && error) return <Empty>{error}</Empty>;
  if (!data) return <SkeletonRegion label="이슈 상세를 불러오는 중" className="p-4 space-y-4"><Skeleton className="h-5 w-2/3" /><SkeletonLines lines={5} /></SkeletonRegion>;
  const { issue, events, hourly } = data;
  const ev = events[sample];

  return (
    <div className="h-full flex min-w-0">
      <div className="flex-1 min-w-0 overflow-y-auto px-4 md:px-6 py-5 space-y-4" data-testid="issue-detail">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className={`badge ${KIND_CLASS[issue.kind]}`}>{KIND_LABEL[issue.kind]}</span>
            <span className="text-zinc-400" data-testid="issue-status">{STATUS_LABEL[issue.status]}{issue.regressed && issue.status === 'open' ? ' · 재발' : ''}</span>
            <span className="text-zinc-400">{projectName(issue.projectId)}</span>
          </div>
          <h2 className="text-[17px] font-semibold text-zinc-100 mt-2 break-words">{issue.title}</h2>
          {issue.culprit && <div className="font-mono text-[13px] text-zinc-400 mt-1.5 break-all">위치: {issue.culprit}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-[14px]">
          <div><div className="text-zinc-400 text-[13px]">발생</div><div className="tabular-nums text-zinc-100" data-testid="issue-count">{issue.count}회</div></div>
          <div><div className="text-zinc-400 text-[13px]">처음</div><div className="text-zinc-300" title={new Date(issue.firstSeen).toLocaleString()}>{relativeTime(new Date(issue.firstSeen).toISOString())}</div></div>
          <div><div className="text-zinc-400 text-[13px]">마지막</div><div className="text-zinc-300" title={new Date(issue.lastSeen).toLocaleString()}>{relativeTime(new Date(issue.lastSeen).toISOString())}</div></div>
          <div><div className="text-zinc-400 text-[13px]">24시간 (샘플 기준)</div><Sparkline label="시간별 발생" values={hourly} max={Math.max(1, ...hourly)} width={140} height={28} stroke="stroke-red-400" /></div>
        </div>
        <div className="flex flex-wrap gap-2">
          {issue.status !== 'resolved' && <Act onClick={() => void setStatus('resolved')}>해결 처리</Act>}
          {issue.status !== 'ignored' && <Act onClick={() => void setStatus('ignored')}>무시</Act>}
          {issue.status !== 'open' && <Act onClick={() => void setStatus('open')}>다시 열기</Act>}
          <span className="w-px bg-zinc-800 mx-1" />
          <Act primary onClick={() => setChat(true)}>Claude에게 보여주기</Act>
          <Act onClick={() => setTerminalAsk(true)}>이 이슈로 새 터미널 열기</Act>
          <Act onClick={() => void copyPrompt()}>{copied ? '복사됨' : '프롬프트 복사'}</Act>
        </div>
        {error && <p role="alert" className="text-[14px] text-red-300">{error}</p>}
        <p className="text-[13px] text-zinc-400">해결 처리한 뒤 같은 오류가 다시 나오면 "재발"로 다시 열리고 알림이 갑니다.</p>

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-[17px] font-semibold text-zinc-200 flex-1">샘플 {events.length ? `${sample + 1}/${events.length}` : ''}</h3>
            <button disabled={sample >= events.length - 1} onClick={() => setSample(sample + 1)} className="btn btn-sm border border-zinc-700 text-zinc-300">이전</button>
            <button disabled={sample <= 0} onClick={() => setSample(sample - 1)} className="btn btn-sm border border-zinc-700 text-zinc-300">다음</button>
          </div>
          {ev ? (
            <>
              <div className="text-[13px] text-zinc-400">{new Date(ev.at).toLocaleString()} · {ev.source ?? ''} · 저장 전 가림 처리됨</div>
              {ev.sql && (
                <>
                  <div className="text-[13px] text-zinc-400">관련 SQL</div>
                  <pre className="text-[13px] font-mono whitespace-pre-wrap break-all bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-sky-200" data-testid="issue-sql">{ev.sql}</pre>
                </>
              )}
              <pre className="text-[13px] leading-[17px] font-mono whitespace-pre-wrap break-all bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-zinc-300 max-h-[420px] overflow-auto" data-testid="issue-sample">{ev.text}</pre>
            </>
          ) : <Empty>샘플이 없습니다 (30일이 지나면 지워집니다)</Empty>}
        </section>
      </div>
      {chat && <IssueChat id={id} onClose={() => setChat(false)} />}
      {terminalAsk && (
        <ConfirmDialog title="이 이슈로 새 터미널 열기" confirmLabel="터미널 열기" onCancel={() => setTerminalAsk(false)} onConfirm={() => void newTerminal()}>
          <p>가림 처리한 오류 내용을 프로젝트의 <code className="font-mono">.aioffice/issues/issue-{id}.md</code>에 쓰고(git에서 제외되는 앱 전용 폴더), 새 Claude 터미널을 그 파일을 읽으라는 첫 메시지로 시작합니다.</p>
          <p className="text-zinc-400">터미널은 평소처럼 직접 보고 승인하며 진행합니다. 앱은 코드를 고치지 않습니다.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function Act({ children, onClick, primary }: { children: React.ReactNode; onClick: () => void; primary?: boolean }) {
  return (
    <button onClick={onClick} className={`btn ${primary ? 'btn-accent' : 'border border-zinc-700 text-zinc-300 hover:bg-zinc-800'}`}>{children}</button>
  );
}

// ── Claude panel ──

function IssueChat({ id, onClose }: { id: number; onClose: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [maskLiterals, setMaskLiterals] = useState(true);
  const [agreed, setAgreed] = useState(false);
  const [text, setText] = useState('원인과 수정 방법을 알려줘');
  const [model, setModel] = useState<'haiku' | 'sonnet'>('haiku');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<{ messages: ChatMessage[] }>(`/api/ops/issues/${id}/assist`).then((r) => { setMessages(r.messages); if (r.messages.length) setAgreed(true); }).catch(() => {});
  }, [id]);
  useEffect(() => {
    api<Preview>(`/api/ops/issues/${id}/preview`, { method: 'POST', body: JSON.stringify({ maskLiterals }) }).then(setPreview).catch((e) => setError(apiError(e).message));
  }, [id, maskLiterals]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [messages, busy]);

  async function send() {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    const msg = text.trim();
    setText('');
    setMessages((m) => [...m, { id: -Date.now(), role: 'user', text: msg, at: new Date().toISOString() }]);
    try {
      const r = await api<{ messages: ChatMessage[] }>(`/api/ops/issues/${id}/assist`, { method: 'POST', body: JSON.stringify({ message: msg, model, maskLiterals }) });
      setMessages(r.messages);
    } catch (e) { setError(apiError(e).message); }
    finally { setBusy(false); }
  }

  async function clear() {
    await api(`/api/ops/issues/${id}/assist`, { method: 'DELETE' }).catch(() => {});
    setMessages([]);
  }

  return (
    <aside className="fixed inset-0 z-40 md:left-auto md:w-[420px] lg:static lg:inset-auto lg:z-auto w-full shrink-0 md:border-l border-zinc-800 flex flex-col bg-zinc-950 lg:bg-zinc-950/40" data-testid="issue-chat" aria-label="Claude 분석">
      <div className="flex items-center gap-2 h-12 shrink-0 px-4 border-b border-zinc-800">
        <span className="text-[15px] font-semibold text-zinc-200 flex-1 min-w-0 truncate">Claude 분석 (읽기 전용)</span>
        <select aria-label="모델" value={model} onChange={(e) => setModel(e.target.value as 'haiku' | 'sonnet')} className="field field-sm bg-zinc-900">
          <option value="haiku">haiku</option>
          <option value="sonnet">sonnet</option>
        </select>
        {messages.length > 0 && <button onClick={() => void clear()} className="text-[13px] text-zinc-400 hover:text-zinc-200 shrink-0 h-9 lg:h-auto">대화 지우기</button>}
        <button onClick={onClose} className="text-[13px] text-zinc-400 hover:text-zinc-200 shrink-0 h-9 lg:h-auto">닫기</button>
      </div>
      <div ref={box} className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {!agreed ? (
          <div className="space-y-3" data-testid="send-preview">
            <p className="text-[14px] text-zinc-300">아래 내용이 Claude(Anthropic)로 전송됩니다. 확인한 뒤 보내세요.</p>
            <label className="flex items-center gap-2 text-[14px] text-zinc-300">
              <input type="checkbox" checked={maskLiterals} onChange={(e) => setMaskLiterals(e.target.checked)} /> SQL 값(문자열·숫자) 가리기
            </label>
            {preview && (
              <>
                <ul className="text-[13px] text-zinc-400 list-disc pl-4">{preview.excluded.map((x) => <li key={x}>{x}</li>)}</ul>
                <div className="text-[13px] text-zinc-400">Claude가 읽을 수 있는 폴더(읽기만): <span className="font-mono">{preview.readDirs.join(', ') || '없음'}</span></div>
                <pre className="text-[12px] leading-[15px] font-mono whitespace-pre-wrap break-all bg-zinc-950 border border-zinc-800 rounded-lg p-3 text-zinc-300 max-h-[360px] overflow-auto" data-testid="preview-text">{preview.context}</pre>
              </>
            )}
            <button onClick={() => setAgreed(true)} disabled={!preview} className="btn btn-accent w-full">이 내용으로 질문하기</button>
          </div>
        ) : (
          <>
            {messages.length === 0 && <p className="text-[14px] text-zinc-400">질문을 보내면 Claude가 오류와 관련 코드를 읽고 원인·수정 방향을 답합니다.</p>}
            {messages.map((m) => (
              <div key={m.id} className={`text-[14px] leading-5 whitespace-pre-wrap break-words rounded-lg px-3 py-2 ${m.role === 'user' ? 'bg-zinc-800 text-zinc-100 ml-8' : 'bg-zinc-900 border border-zinc-800 text-zinc-200 mr-4'}`} data-testid={`chat-${m.role}`}>
                {m.text}
              </div>
            ))}
            {busy && <div className="text-[14px] text-zinc-400" role="status">Claude가 읽고 있습니다… (프로젝트 파일을 보면 1~2분 걸릴 수 있습니다)</div>}
          </>
        )}
        {error && <p role="alert" className="text-[14px] text-red-300">{error}</p>}
      </div>
      {agreed && (
        <div className="border-t border-zinc-800 p-3 space-y-2">
          <textarea aria-label="Claude에게 질문" rows={3} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send(); }}
            className="field w-full" />
          <div className="flex flex-wrap md:flex-nowrap items-center gap-2">
            <span className="text-[12px] text-zinc-400 flex-1 min-w-0">SQL 값 {maskLiterals ? '가림' : '포함'} · Ctrl+Enter로 보내기</span>
            <button onClick={() => setAgreed(false)} className="text-[13px] text-zinc-400 hover:text-zinc-200">보낼 내용 다시 보기</button>
            <button onClick={() => void send()} disabled={busy || !text.trim()} className="btn btn-sm btn-accent">보내기</button>
          </div>
        </div>
      )}
    </aside>
  );
}

// ── log sources ──

function SourcesPanel({ projects, initialProject }: { projects: Project[]; initialProject: string }) {
  const [projectId, setProjectId] = useState(initialProject);
  const [sources, setSources] = useState<LogSource[]>([]);
  const [suggestions, setSuggestions] = useState<SourceSuggestion[]>([]);
  const [tail, setTail] = useState(false);
  const [manual, setManual] = useState('');
  const [manualKind, setManualKind] = useState<'error' | 'app' | 'jdbc'>('error');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!projectId) return;
    api<{ sources: LogSource[] }>(`/api/ops/log-sources?projectId=${projectId}`).then((r) => setSources(r.sources)).catch(() => {});
    api<{ suggestions: SourceSuggestion[] }>(`/api/ops/log-sources/suggest?projectId=${projectId}`).then((r) => setSuggestions(r.suggestions)).catch(() => setSuggestions([]));
  }, [projectId]);
  useEffect(() => {
    load();
    return onWsMessage((m) => { if (m.type === 'ops.log-sources') load(); });
  }, [load]);
  useEffect(() => { if (!projectId && initialProject) setProjectId(initialProject); }, [initialProject, projectId]);

  async function add(p: string, kind: 'error' | 'app' | 'jdbc') {
    setError(null);
    try { await api('/api/ops/log-sources', { method: 'POST', body: JSON.stringify({ projectId, path: p, kind, start: tail ? 'tail' : 'end' }) }); setManual(''); load(); }
    catch (e) { setError(apiError(e).message); }
  }
  async function patch(s: LogSource, body: Record<string, unknown>) {
    try { await api(`/api/ops/log-sources/${s.id}`, { method: 'PATCH', body: JSON.stringify(body) }); load(); } catch (e) { setError(apiError(e).message); }
  }
  async function remove(s: LogSource) {
    try { await api(`/api/ops/log-sources/${s.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(apiError(e).message); }
  }

  const select = 'field field-sm';
  return (
    <div className="shrink-0 max-h-[46%] overflow-y-auto border-b border-zinc-800 bg-zinc-950/40 px-4 md:px-6 py-4 space-y-3" data-testid="sources-panel">
      <div className="flex flex-wrap md:flex-nowrap items-center gap-x-3 gap-y-2">
        <h3 className="text-[15px] font-semibold text-zinc-200">로그 출처</h3>
        <select aria-label="출처 프로젝트" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={select}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <span className="text-[13px] text-zinc-400">원본 로그는 복사·수정하지 않고, 읽은 위치만 기억합니다. 에러 전용 파일은 모든 기록을, SQL 로그는 실패한 쿼리만, 일반 로그는 ERROR와 스택만 이슈로 만듭니다.</span>
      </div>
      {error && <p role="alert" className="text-[14px] text-red-300">{error}</p>}
      {sources.length > 0 && (
        <div className="overflow-x-auto">
        <table className="w-full min-w-[600px] lg:min-w-0 text-[13px]" data-testid="source-table">
          <tbody>
            {sources.map((s) => (
              <tr key={s.id} className="border-b border-zinc-800/60" data-testid="source-row">
                <td className="py-2.5 pr-3 font-mono text-zinc-300 break-all">{s.path}</td>
                <td className="py-2.5 px-3">
                  <select aria-label="종류" value={s.kind} onChange={(e) => void patch(s, { kind: e.target.value })} className={select}>
                    {(['error', 'jdbc', 'app'] as const).map((k) => <option key={k} value={k}>{SOURCE_KIND_LABEL[k]}</option>)}
                  </select>
                </td>
                <td className="py-2.5 px-3 text-zinc-400 tabular-nums">{s.size !== null ? `${formatBytes(s.offset)} / ${formatBytes(s.size)}` : '—'}</td>
                <td className={`py-2.5 px-3 ${s.error ? 'text-red-300' : 'text-zinc-400'}`}>{s.error ?? (s.lastReadAt ? '읽는 중' : '대기')}</td>
                <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                  <label className="mr-2 text-zinc-400"><input type="checkbox" checked={s.enabled} onChange={(e) => void patch(s, { enabled: e.target.checked })} /> 켬</label>
                  <button onClick={() => void remove(s)} className="text-zinc-400 hover:text-red-300">빼기</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[13px] text-zinc-400">찾은 로그 파일</span>
          <label className="text-[13px] text-zinc-400 flex items-center gap-1.5"><input type="checkbox" checked={tail} onChange={(e) => setTail(e.target.checked)} /> 등록할 때 최근 2MB도 읽기 (기본: 지금부터)</label>
        </div>
        {suggestions.length === 0 ? <p className="text-[13px] text-zinc-500">프로젝트 안에서 .log 파일을 찾지 못했습니다</p> : (
          <ul className="space-y-1" data-testid="source-suggestions">
            {suggestions.map((s) => (
              <li key={s.path} className="flex flex-wrap md:flex-nowrap items-center gap-x-3 gap-y-1 text-[13px]">
                <span className="font-mono text-zinc-300 flex-1 min-w-0 basis-full md:basis-0 truncate" title={s.path}>{s.rel}</span>
                <span className="text-zinc-400 mr-auto md:mr-0">{SOURCE_KIND_LABEL[s.kind]} · {formatBytes(s.size)}</span>
                <button onClick={() => void add(s.path, s.kind)} className="btn btn-sm border border-zinc-700 text-zinc-300 hover:bg-zinc-800">추가</button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-2">
          <input aria-label="로그 파일 경로" placeholder="직접 입력: 절대 경로 또는 프로젝트 기준 상대 경로" value={manual} onChange={(e) => setManual(e.target.value)} className="field field-sm flex-1 min-w-0 font-mono" />
          <select aria-label="직접 입력 종류" value={manualKind} onChange={(e) => setManualKind(e.target.value as 'error' | 'app' | 'jdbc')} className={select}>
            {(['error', 'jdbc', 'app'] as const).map((k) => <option key={k} value={k}>{SOURCE_KIND_LABEL[k]}</option>)}
          </select>
          <button onClick={() => void add(manual, manualKind)} disabled={!manual.trim() || !projectId} className="btn btn-sm border border-zinc-700 text-zinc-300 enabled:hover:bg-zinc-800">등록</button>
        </div>
      </div>
    </div>
  );
}

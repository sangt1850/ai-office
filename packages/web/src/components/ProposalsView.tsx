import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { apiError } from '../lib/harness';
import { onWsMessage } from '../lib/ws';
import { useAppStore } from '../stores/app';
import { diffLines, withContext } from '../lib/diff';
import { relativeTime, sqliteTime } from '../lib/format';
import { ScopeBadge } from './DiffDialog';
import { useApply, Btn } from './harness/common';
import { AssistPanel } from './harness/AssistPanel';
import { AskDialog, type AskRequest } from './harness/AskDialog';

type Category = 'unknown' | 'violated' | 'unaware' | 'invisible';
interface Evidence { sessionId: string | null; at: string | null; text: string }
interface Candidate {
  id: number; projectId: string; projectName: string; signal: string; category: Category; title: string; prescription: string;
  action: 'rule' | 'hook' | 'delete' | 'edit' | 'unhook'; targetKey: string; rule: string | null; hookId: string | null; customDraft: string | null;
  evidence: Evidence[]; occurrences: number; status: 'open' | 'applied' | 'rejected' | 'pattern'; rejectReason: string | null; changeId: number | null; createdAt: string; updatedAt: string;
}
interface DraftView { key: string; before: string; after: string; hash: string; scope: 'team' | 'personal' | 'global'; deleteFile: boolean }

const CATEGORY: Record<Category, string> = { unknown: '몰라서 틀림', violated: '알면서 어김', unaware: '틀린 걸 몰랐음', invisible: '볼 수 없었음' };
const ACTION: Record<string, string> = { rule: '규칙 추가', hook: '훅 켜기', delete: '삭제', edit: '고치기', unhook: '훅 삭제' };
const SIGNAL: Record<string, string> = { 'repeat-error': '같은 오류 반복', 'repeat-denial': '같은 명령 반복 거부', correction: '사용자 정정', gate: '검사 실패로 종료 차단', guard: '훅 차단 반복', health: '하네스 점검', 'hook-error': '훅 실행 실패', manual: '실행기록에서 고름' };

type Tab = 'open' | 'pattern' | 'done';
const inTab = (st: Candidate['status'], tab: Tab) => (tab === 'done' ? st === 'applied' || st === 'rejected' : st === tab);

export function ProposalsView() {
  const [list, setList] = useState<Candidate[] | null>(null);
  const [scope, setScope] = useState<string>('all');
  const [status, setStatus] = useState<Tab>('open');
  const [ask, setAsk] = useState<AskRequest | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ candidate: Candidate; draft: DraftView } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>('list');
  const [error, setError] = useState<string | null>(null);
  const openRuns = useAppStore((s) => s.openRuns);
  const { open, dialog } = useApply(detail ? { projectId: detail.candidate.projectId } : {}, 0);

  const load = useCallback(() => {
    api<Candidate[]>('/api/ratchet').then(setList).catch((e) => setError(apiError(e).message));
  }, []);

  const scan = useCallback(async () => {
    setScanning(true);
    setScanMsg(null);
    try {
      const r = await api<{ created: number; updated: number; patterns: number }>('/api/ratchet/scan', { method: 'POST', body: JSON.stringify({}) });
      setScanMsg([r.created ? `새 제안 ${r.created}건` : '새 제안이 없습니다', r.patterns ? `참고 패턴 ${r.patterns}건` : null].filter(Boolean).join(' · '));
      load();
    } catch (e) { setError(apiError(e).message); } finally { setScanning(false); }
  }, [load]);

  useEffect(() => { load(); void scan(); }, [load, scan]);
  useEffect(() => onWsMessage((m) => { if (m.type === 'ratchet.changed') load(); }), [load]);

  const projects = useMemo(() => [...new Map((list ?? []).map((c) => [c.projectId, c.projectName])).entries()], [list]);
  const shown = useMemo(() => (list ?? []).filter((c) => (scope === 'all' || c.projectId === scope) && inTab(c.status, status)), [list, scope, status]);

  useEffect(() => {
    if (sel === null || !shown.some((c) => c.id === sel)) setSel(shown[0]?.id ?? null);
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadDetail = useCallback((id: number) => {
    api<{ candidate: Candidate; draft: DraftView }>(`/api/ratchet/${id}`).then(setDetail).catch((e) => setError(apiError(e).message));
  }, []);
  useEffect(() => { setDetail(null); setRejecting(null); if (sel !== null) loadDetail(sel); }, [sel, loadDetail]);

  const diff = useMemo(() => (detail ? withContext(diffLines(detail.draft.before, detail.draft.after), 3) : []), [detail]);
  /** A rule/edit proposal whose draft changes nothing (no rule line written yet) cannot be approved. */
  const noDraft = !!detail && (detail.candidate.action === 'rule' || detail.candidate.action === 'edit') && !detail.draft.deleteFile && detail.draft.after === detail.draft.before;

  async function classify() {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      setDetail(await api(`/api/ratchet/${detail.candidate.id}/classify`, { method: 'POST', body: JSON.stringify({}) }));
      load();
    } catch (e) { setError(apiError(e).message); } finally { setBusy(false); }
  }

  async function doReject() {
    if (!detail) return;
    try {
      await api(`/api/ratchet/${detail.candidate.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: rejecting ?? '' }) });
      setRejecting(null);
      load();
    } catch (e) { setError(apiError(e).message); }
  }

  function approve() {
    if (!detail) return;
    const c = detail.candidate;
    open({
      title: `제안 적용: ${c.title}`,
      reason: `제안: ${c.title}`,
      source: 'proposal',
      applyLabel: detail.draft.deleteFile ? '삭제' : undefined,
      files: [{ key: detail.draft.key, file: detail.draft.key.replace(/^[a-z]+:/, ''), scope: detail.draft.scope, before: detail.draft.before, after: detail.draft.after, text: detail.draft.deleteFile ? null : detail.draft.after, expectedHash: detail.draft.hash }],
      onDone: (changes) => {
        void api(`/api/ratchet/${c.id}/applied`, { method: 'POST', body: JSON.stringify({ changeId: changes[0]?.id ?? null }) }).then(() => { load(); loadDetail(c.id); });
      },
    });
  }

  async function promote() {
    if (!detail) return;
    try {
      await api(`/api/ratchet/${detail.candidate.id}/promote`, { method: 'POST', body: '{}' });
      setStatus('open');
      load();
    } catch (e) { setError(apiError(e).message); }
  }

  function askTerminal() {
    if (!detail) return;
    const c = detail.candidate;
    setAsk({
      projectId: c.projectId,
      title: `터미널에서 고치기: ${c.title}`,
      request: `아래 근거를 보고 같은 실수가 반복되지 않도록 하네스를 고쳐줘. 처방 후보: ${c.prescription}${c.rule ? `\n초안 규칙: ${c.rule}` : ''}`,
      keys: [detail.draft.key],
      proposalId: c.id,
    });
  }

  async function saveDraft(d: string) {
    if (!detail) return;
    setDetail(await api(`/api/ratchet/${detail.candidate.id}`, { method: 'PATCH', body: JSON.stringify({ draft: d }) }));
  }

  const c = detail?.candidate;
  return (
    <div className="flex-1 flex flex-col h-full bg-zinc-900 overflow-hidden">
      <header className="shrink-0 flex items-center gap-x-4 gap-y-2 px-4 md:px-6 py-5 border-b border-zinc-800 flex-wrap">
        <div className="flex-1 min-w-0">
          <h1 className="text-[22px] leading-6 font-semibold text-zinc-100">제안함</h1>
          <span className="block text-[14px] text-zinc-400 mt-1">확실한 신호(훅 실패, 점검, 실행기록에서 고른 장면)만 제안이 됩니다. 나머지 반복 패턴은 참고로만 모아 둡니다. 승인하기 전에는 아무 파일도 바뀌지 않습니다</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {scanMsg && <span className="text-[13px] text-zinc-400" role="status">{scanMsg}</span>}
          <Btn onClick={() => void scan()} disabled={scanning}>{scanning ? '분석 중…' : '지금 분석'}</Btn>
        </div>
      </header>
      <div className="shrink-0 flex items-center gap-2 px-4 md:px-6 py-3 border-b border-zinc-800 flex-wrap">
        <div role="group" aria-label="상태" className="segmented">
          <button aria-pressed={status === 'open'} onClick={() => setStatus('open')}>열린 제안</button>
          <button aria-pressed={status === 'pattern'} onClick={() => setStatus('pattern')} data-testid="tab-pattern">참고 패턴</button>
          <button aria-pressed={status === 'done'} onClick={() => setStatus('done')}>처리됨</button>
        </div>
        <div role="group" aria-label="범위" className="flex gap-1.5 flex-wrap">
          <button aria-pressed={scope === 'all'} onClick={() => setScope('all')} className={`inline-flex items-center h-9 md:h-7 px-3 rounded-full text-[14px] border ${scope === 'all' ? 'border-blue-500 bg-blue-950 text-blue-100' : 'border-zinc-700 text-zinc-300'}`}>전체 {list?.filter((x) => inTab(x.status, status)).length ?? 0}</button>
          {projects.map(([id, name]) => (
            <button key={id} aria-pressed={scope === id} onClick={() => setScope(id)} className={`inline-flex items-center h-9 md:h-7 px-3 rounded-full text-[14px] border ${scope === id ? 'border-blue-500 bg-blue-950 text-blue-100' : 'border-zinc-700 text-zinc-300'}`}>{name}</button>
          ))}
        </div>
      </div>

      <div className="flex flex-1 min-h-0">
        <ul aria-label="제안 목록" className={`${phonePane === 'detail' ? 'hidden md:block' : ''} w-full md:w-[300px] shrink-0 md:border-r border-zinc-800 p-2 overflow-y-auto space-y-0.5`}>
          {list && shown.length === 0 && <li className="px-3 py-2.5 text-[14px] text-zinc-400">{status === 'open' ? '열린 제안이 없습니다. 실행기록에서 장면을 골라 "규칙으로 만들기"를 누르거나, 참고 패턴을 제안으로 올릴 수 있습니다.' : status === 'pattern' ? '모인 패턴이 없습니다.' : '처리한 제안이 없습니다.'}</li>}
          {shown.map((x) => (
            <li key={x.id}>
              <button onClick={() => { setSel(x.id); setPhonePane('detail'); }} aria-pressed={sel === x.id} data-testid="proposal-item"
                className={`w-full text-left px-3 py-2.5 rounded-md border flex flex-col gap-1 ${sel === x.id ? 'bg-slate-800 border-blue-500' : 'border-transparent hover:bg-zinc-800/60'}`}>
                <span className="flex items-center gap-2 text-[13px] text-zinc-400"><span>{x.projectName}</span><span className="badge ml-auto border border-zinc-700 text-zinc-300">{x.status === 'open' ? ACTION[x.action] : x.status === 'pattern' ? '패턴' : x.status === 'applied' ? '적용됨' : '거절됨'}</span></span>
                <span className="text-[14px] font-medium text-zinc-100">{x.title}</span>
                <span className="text-[12px] text-zinc-400">{SIGNAL[x.signal] ?? x.signal} · {x.occurrences}회</span>
              </button>
            </li>
          ))}
        </ul>

        <div className={`${phonePane === 'list' ? 'hidden md:flex' : 'flex'} flex-col lg:flex-row flex-1 min-w-0 min-h-0 overflow-y-auto lg:overflow-visible`}>
        <section aria-label="제안 상세" className="shrink-0 lg:shrink lg:flex-1 min-w-0 lg:overflow-y-auto px-4 md:px-6 py-5 space-y-4">
          <button onClick={() => setPhonePane('list')} className="btn btn-sm btn-ghost md:hidden">← 목록</button>
          {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>}
          {c && detail && (
            <>
              <div className="space-y-1">
                <div className="text-[13px] text-zinc-400">{c.projectName} · {CATEGORY[c.category]} · {SIGNAL[c.signal] ?? c.signal} {c.occurrences}회</div>
                <h2 className="text-[22px] leading-6 font-semibold text-zinc-100" data-testid="proposal-title">{c.title}</h2>
              </div>
              <dl className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[14px]">
                <dt className="text-zinc-400">근거</dt>
                <dd className="space-y-1" data-testid="proposal-evidence">
                  {c.evidence.map((e, i) => (
                    <div key={i} className="text-zinc-300">
                      {e.text}
                      {e.sessionId && <button onClick={() => openRuns(c.projectId, e.sessionId)} className="ml-2 text-[13px] text-blue-300 hover:text-blue-200">기록 보기</button>}
                    </div>
                  ))}
                </dd>
                <dt className="text-zinc-400">처방</dt><dd className="text-zinc-200">{c.prescription}</dd>
                <dt className="text-zinc-400">위치</dt><dd className="flex items-center gap-2 min-w-0"><span className="font-mono text-[13px] text-zinc-300 min-w-0 break-all">{detail.draft.key.replace(/^[a-z]+:/, '')}</span><ScopeBadge scope={detail.draft.scope} /></dd>
                {c.status === 'pattern' && (<><dt className="text-zinc-400">패턴</dt><dd className="text-zinc-300">자동으로 감지한 반복입니다. 잡음일 수 있어 배지를 띄우지 않습니다. 고칠 가치가 있으면 제안으로 올리세요</dd></>)}
                {c.status === 'rejected' && (<><dt className="text-zinc-400">거절</dt><dd className="text-zinc-300">{c.rejectReason ?? '(이유 없음)'} · 같은 신호로 다시 제안하지 않습니다</dd></>)}
                {c.status === 'applied' && (<><dt className="text-zinc-400">적용</dt><dd className="text-emerald-300">적용됨{c.changeId ? ` · 변경 #${c.changeId}` : ''} · {relativeTime(sqliteTime(c.updatedAt))}</dd></>)}
              </dl>
              {c.status === 'pattern' && (
                <div className="flex gap-2 flex-wrap">
                  <Btn kind="primary" onClick={() => void promote()} testId="pattern-promote">제안으로 올리기</Btn>
                  <Btn onClick={() => void doReject()} testId="pattern-dismiss">무시</Btn>
                </div>
              )}
              {c.status === 'open' && (
                <div className="border border-zinc-800 rounded-lg overflow-hidden">
                  <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-zinc-950/60 border-b border-zinc-800 text-[13px]">
                    <span className="font-mono text-zinc-300 flex-1 min-w-0 break-all">{detail.draft.key.replace(/^[a-z]+:/, '')}</span>
                    {c.customDraft !== null && <span className="text-emerald-300">대화로 고친 초안</span>}
                    {c.action === 'edit' && c.customDraft === null && <span className="text-zinc-400">오른쪽 대화 패널에서 어떻게 고칠지 말해 주세요</span>}
                    {detail.draft.deleteFile && <span className="text-red-300">파일 삭제</span>}
                  </div>
                  <pre className="m-0 py-2 font-mono text-[13px] leading-[1.7] bg-sunken overflow-x-auto max-h-[340px]" data-testid="proposal-diff">
                    {diff.map((l, i) => l.kind === 'gap' ? <div key={i} className="px-3 text-zinc-500">⋯ {l.count}줄 같음</div>
                      : <div key={i} className={`px-3 whitespace-pre ${l.kind === 'add' ? 'bg-emerald-950 text-emerald-300' : l.kind === 'del' ? 'bg-red-950/70 text-red-300' : 'text-zinc-400'}`}>{l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}</div>)}
                  </pre>
                </div>
              )}
              {c.status === 'open' && (
                rejecting !== null ? (
                  <div className="flex flex-wrap items-center gap-2 bg-zinc-950/60 border border-zinc-800 rounded-lg px-4 py-3">
                    <input aria-label="거절 이유" autoFocus value={rejecting} onChange={(e) => setRejecting(e.target.value)} placeholder="거절 이유 (선택)" className="field flex-1 min-w-[160px]" />
                    <Btn kind="danger" onClick={() => void doReject()}>거절 확정</Btn>
                    <Btn kind="ghost" onClick={() => setRejecting(null)}>취소</Btn>
                  </div>
                ) : (
                  <div className="flex gap-2 flex-wrap">
                    {c.action === 'rule' && <Btn kind={noDraft ? 'primary' : 'default'} onClick={() => void classify()} disabled={busy}>{busy ? 'Claude가 쓰는 중…' : noDraft ? 'Claude로 규칙 쓰기' : 'Claude로 다시 쓰기'}</Btn>}
                    <Btn onClick={askTerminal} testId="proposal-ask">터미널에서 고치기</Btn>
                    <Btn onClick={() => setRejecting('')}>거절</Btn>
                    {noDraft && c.action === 'rule' && <span className="self-center text-[13px] text-zinc-400" data-testid="proposal-nodraft">규칙 문장이 아직 없습니다. Claude로 규칙을 쓰거나 대화 패널로 초안을 만든 뒤 승인할 수 있습니다.</span>}
                    <div className="ml-auto"><Btn kind={noDraft ? 'default' : 'primary'} disabled={noDraft} onClick={approve}>승인하고 적용</Btn></div>
                  </div>
                )
              )}
            </>
          )}
          {!c && list && shown.length > 0 && <p className="text-[14px] text-zinc-400">제안을 고르세요.</p>}
        </section>

        {c && detail && c.status === 'open' && !detail.draft.deleteFile && (
          <div className="h-[560px] lg:h-auto w-full lg:w-[340px] shrink-0 min-h-0">
            <AssistPanel
              key={c.id}
              target={{ projectId: c.projectId }}
              threadKey={`ratchet:${c.id}`}
              fileKey={detail.draft.key}
              draft={detail.draft.after}
              context={`반복된 실수: ${c.title}\n처방: ${c.prescription}\n근거:\n${c.evidence.map((e) => `- ${e.text}`).join('\n')}`}
              placeholder="예: 이 규칙은 web에만 해당돼"
              onDraft={(d) => void saveDraft(d)}
            />
          </div>
        )}
        </div>
      </div>
      {dialog}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

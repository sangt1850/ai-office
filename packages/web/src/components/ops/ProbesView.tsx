import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../../api/client';
import { onWsMessage } from '../../lib/ws';
import { apiError } from '../../lib/harness';
import { SkeletonList, SkeletonRegion } from '../Skeleton';
import { ConfirmDialog, Empty, PageHeader, Sparkline } from './common';

type ProbeState = 'up' | 'slow' | 'down' | 'unknown' | 'paused';
interface ProbeView {
  id: string; projectId: string | null; name: string; url: string; expectStatus: number | null; keyword: string | null;
  intervalSec: number; timeoutMs: number; slowMs: number; enabled: boolean;
  state: ProbeState;
  last: { at: number; ok: boolean; ms: number; status: number | null; error: string | null } | null;
  recent: { at: number; ok: boolean; ms: number }[];
  uptime24h: number | null;
  avgMs24h: number | null;
}
interface Suggestion { projectId: string; name: string; url: string; keyword: string | null }

const STATE: Record<ProbeState, { label: string; dot: string; text: string }> = {
  up: { label: '정상', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  slow: { label: '느림', dot: 'bg-amber-400', text: 'text-amber-300' },
  down: { label: '다운', dot: 'bg-red-400', text: 'text-red-300' },
  unknown: { label: '확인 전', dot: 'bg-zinc-500', text: 'text-zinc-400' },
  paused: { label: '일시정지', dot: 'bg-zinc-700', text: 'text-zinc-500' },
};

export function ProbesView() {
  const [probes, setProbes] = useState<ProbeView[] | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [editing, setEditing] = useState<ProbeView | Partial<ProbeView> | null>(null);
  const [confirm, setConfirm] = useState<ProbeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ probes: ProbeView[]; suggestions: Suggestion[] }>('/api/ops/probes')
      .then((r) => { setProbes(r.probes); setSuggestions(r.suggestions); })
      .catch((e) => setError(apiError(e).message));
  }, []);

  useEffect(() => {
    load();
    api<Project[]>('/api/projects').then(setProjects).catch(() => {});
    return onWsMessage((m) => { if (m.type === 'ops.probes' || m.type === 'ops.probe.result' || m.type.startsWith('project.')) load(); });
  }, [load]);

  const names = useMemo(() => Object.fromEntries(projects.map((p) => [p.id, p.name])), [projects]);

  async function check(p: ProbeView) {
    setChecking(p.id);
    try { await api(`/api/ops/probes/${p.id}/check`, { method: 'POST' }); load(); }
    catch (e) { setError(apiError(e).message); }
    finally { setChecking(null); }
  }

  async function toggle(p: ProbeView) {
    try {
      await api(`/api/ops/probes/${p.id}`, { method: 'PUT', body: JSON.stringify(toInput({ ...p, enabled: !p.enabled })) });
      load();
    } catch (e) { setError(apiError(e).message); }
  }

  async function remove(p: ProbeView) {
    try { await api(`/api/ops/probes/${p.id}`, { method: 'DELETE' }); setConfirm(null); load(); }
    catch (e) { setError(apiError(e).message); }
  }

  return (
    <div className="flex-1 h-full flex flex-col bg-zinc-900 overflow-hidden" data-testid="probes-view">
      <PageHeader title="헬스체크" sub="서버가 살아 있는지 주기적으로 HTTP로 확인합니다. 두 번 연속 실패하면 다운으로 보고 알립니다."
        actions={<button onClick={() => setEditing({})} className="px-3 py-1.5 rounded-lg text-[13px] bg-violet-600 hover:bg-violet-500 text-white">+ 헬스체크</button>} />
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
        {error && <p role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{error}</p>}
        {suggestions.length > 0 && !editing && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="probe-suggestions">
            <span className="text-[12px] text-zinc-500">실행 프로필에서 추천:</span>
            {suggestions.map((s) => (
              <button key={s.url} onClick={() => setEditing({ projectId: s.projectId, name: s.name, url: s.url, keyword: s.keyword })}
                className="px-2 py-0.5 rounded-md border border-zinc-700 text-[12px] text-zinc-300 hover:bg-zinc-800">
                {s.name} · {s.url}
              </button>
            ))}
          </div>
        )}
        {editing && <ProbeForm projects={projects} initial={editing} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
        {!probes ? <SkeletonRegion label="헬스체크를 불러오는 중"><SkeletonList rows={3} /></SkeletonRegion> : probes.length === 0 && !editing ? <Empty>헬스체크가 없습니다. 개발 서버의 주소를 추가해 보세요.</Empty> : (
          <ul className="space-y-2" data-testid="probe-list">
            {probes.map((p) => {
              const st = STATE[p.state];
              return (
                <li key={p.id} className="rounded-xl border border-zinc-800 px-4 py-2.5 flex items-center gap-4" data-testid="probe-row">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${st.dot}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="text-[14px] text-zinc-100">{p.name}</span>
                      {p.projectId && <span className="text-[12px] text-zinc-500">{names[p.projectId] ?? ''}</span>}
                      <span className={`text-[12px] ${st.text}`} data-testid="probe-state">{st.label}</span>
                      {p.last && <span className="text-[12px] text-zinc-500 tabular-nums">{p.last.ms}ms{p.last.status ? ` · ${p.last.status}` : ''}</span>}
                    </div>
                    <div className="font-mono text-[12px] text-zinc-500 truncate">{p.url}</div>
                    {p.last?.error && <div className="text-[12px] text-red-300 truncate" data-testid="probe-error">{p.last.error}</div>}
                  </div>
                  <Sparkline label={`${p.name} 응답 시간`} values={p.recent.map((r) => (r.ok ? r.ms : null))} max={Math.max(p.slowMs, 100)} width={120} height={28} stroke="stroke-emerald-400" />
                  <div className="text-right w-24">
                    <div className="text-[13px] tabular-nums text-zinc-200">{p.uptime24h === null ? '—' : `${p.uptime24h}%`}</div>
                    <div className="text-[11px] text-zinc-500">24시간 가용률</div>
                  </div>
                  <div className="flex gap-1.5">
                    <SmallBtn onClick={() => void check(p)} disabled={checking === p.id}>{checking === p.id ? '확인 중…' : '지금 확인'}</SmallBtn>
                    <SmallBtn onClick={() => void toggle(p)}>{p.enabled ? '일시정지' : '다시 켜기'}</SmallBtn>
                    <SmallBtn onClick={() => setEditing(p)}>편집</SmallBtn>
                    <SmallBtn onClick={() => setConfirm(p)}>삭제</SmallBtn>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {confirm && (
        <ConfirmDialog title="헬스체크 삭제" confirmLabel="삭제" danger onCancel={() => setConfirm(null)} onConfirm={() => void remove(confirm)}>
          <p><b>{confirm.name}</b>와 그 기록을 지웁니다.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function SmallBtn({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button onClick={onClick} disabled={disabled} className="px-2.5 py-1 rounded-md text-[12px] border border-zinc-700 text-zinc-300 hover:bg-zinc-800 disabled:opacity-50">{children}</button>;
}

function toInput(p: Partial<ProbeView>) {
  return {
    projectId: p.projectId ?? null, name: p.name ?? '', url: p.url ?? '', expectStatus: p.expectStatus ?? null, keyword: p.keyword || null,
    intervalSec: p.intervalSec ?? 30, timeoutMs: p.timeoutMs ?? 5000, slowMs: p.slowMs ?? 1500, enabled: p.enabled ?? true,
  };
}

function ProbeForm({ projects, initial, onDone, onCancel }: { projects: Project[]; initial: Partial<ProbeView>; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState(() => {
    const i = toInput(initial);
    return { ...i, expectStatus: i.expectStatus ? String(i.expectStatus) : '', keyword: i.keyword ?? '', intervalSec: String(i.intervalSec), timeoutMs: String(i.timeoutMs), slowMs: String(i.slowMs) };
  });
  const [error, setError] = useState<string | null>(null);
  const isEdit = typeof initial.id === 'string';
  const input = 'w-full px-2.5 py-1.5 rounded-md bg-zinc-950 border border-zinc-700 text-[13px] text-zinc-100';

  async function save() {
    setError(null);
    const body = {
      ...f, projectId: f.projectId || null, expectStatus: f.expectStatus ? Number(f.expectStatus) : null, keyword: f.keyword || null,
      intervalSec: Number(f.intervalSec), timeoutMs: Number(f.timeoutMs), slowMs: Number(f.slowMs),
    };
    try {
      await api(isEdit ? `/api/ops/probes/${initial.id}` : '/api/ops/probes', { method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(body) });
      onDone();
    } catch (e) { setError(apiError(e).message); }
  }

  return (
    <div className="rounded-xl border border-violet-900/60 bg-zinc-950/40 p-4 space-y-3" data-testid="probe-form">
      <h3 className="text-[14px] font-semibold text-zinc-200">{isEdit ? '헬스체크 편집' : '헬스체크 추가'}</h3>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-[12px] text-zinc-400">프로젝트
          <select aria-label="프로젝트" className={input} value={f.projectId ?? ''} onChange={(e) => setF({ ...f, projectId: e.target.value || null })}>
            <option value="">(없음)</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="block text-[12px] text-zinc-400">이름
          <input aria-label="이름" className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
      </div>
      <label className="block text-[12px] text-zinc-400">URL (http/https)
        <input aria-label="URL" className={`${input} font-mono`} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="http://127.0.0.1:6301/actuator/health" />
      </label>
      <div className="grid grid-cols-5 gap-3">
        <label className="block text-[12px] text-zinc-400">기대 코드
          <input aria-label="기대 코드" className={input} value={f.expectStatus} onChange={(e) => setF({ ...f, expectStatus: e.target.value.replace(/\D/g, '') })} placeholder="2xx·3xx" />
        </label>
        <label className="block text-[12px] text-zinc-400 col-span-2">응답에 포함될 글자
          <input aria-label="키워드" className={input} value={f.keyword} onChange={(e) => setF({ ...f, keyword: e.target.value })} placeholder={'"UP"'} />
        </label>
        <label className="block text-[12px] text-zinc-400">주기(초)
          <input aria-label="주기" className={input} value={f.intervalSec} onChange={(e) => setF({ ...f, intervalSec: e.target.value.replace(/\D/g, '') })} />
        </label>
        <label className="block text-[12px] text-zinc-400">느림 기준(ms)
          <input aria-label="느림 기준" className={input} value={f.slowMs} onChange={(e) => setF({ ...f, slowMs: e.target.value.replace(/\D/g, '') })} />
        </label>
      </div>
      {error && <p role="alert" className="text-[13px] text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className="px-3 py-1.5 rounded-lg text-[13px] border border-zinc-700 text-zinc-300 hover:bg-zinc-800">취소</button>
        <button onClick={() => void save()} disabled={!f.name.trim() || !f.url.trim()} className="px-3 py-1.5 rounded-lg text-[13px] bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50">저장</button>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../../api/client';
import { onWsMessage } from '../../lib/ws';
import { apiError } from '../../lib/harness';
import { ownerText, useOpsWatch, type ProcOwner } from '../../lib/ops';
import { SkeletonList, SkeletonRegion } from '../Skeleton';
import { ConfirmDialog, Empty, PageHeader, StateDot } from './common';

type RunState = 'stopped' | 'starting' | 'running' | 'exited' | 'crashed' | 'external';
interface RunStatus {
  state: RunState; pid: number | null; startedAt: number | null; endedAt: number | null; exitCode: number | null;
  external?: { name: string | null; cmd: string | null };
}
interface Profile {
  id: string; projectId: string; name: string; cwd: string; command: string; env: Record<string, string>;
  port: number | null; probeUrl: string | null; status: RunStatus;
}
interface Suggestion { name: string; cwd: string; command: string; port: number | null; stack: string; portSource: string | null }
interface Conflict { port: number; pid: number; name: string | null; cmd: string | null; owner: ProcOwner | null }
interface PortRow { port: number; address: string; pid: number; name: string | null; cmd: string | null; owner: ProcOwner | null; protectedReason: string | null }

const STATE_LABEL: Record<RunState, string> = { stopped: '중지', starting: '시작 중', running: '실행 중', exited: '종료', crashed: '비정상 종료', external: '외부에서 실행 중' };

/** `projectId` given → embedded in a project's "서버" tab, scoped to that project. */
export function DevServersView({ projectId }: { projectId?: string } = {}) {
  useOpsWatch();
  const [tab, setTab] = useState<'servers' | 'ports'>('servers');
  return (
    <div className="flex-1 h-full flex flex-col bg-zinc-900 overflow-hidden" data-testid={projectId ? 'project-servers-view' : 'devservers-view'}>
      {!projectId && <PageHeader title="개발 서버 · 포트" sub="프로젝트 서버를 앱에서 켜고 끄고, 어떤 프로세스가 어느 포트를 쓰는지 봅니다" />}
      <div className="shrink-0 flex gap-1 px-6 pt-2 border-b border-zinc-800" role="tablist">
        {([['servers', '개발 서버'], ['ports', '포트']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`px-4 py-2 text-[14px] rounded-t-md ${tab === k ? 'text-zinc-100 bg-zinc-800 border-b-2 border-violet-500' : 'text-zinc-500 hover:text-zinc-300'}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {tab === 'servers' ? <ServersTab projectId={projectId} /> : <PortsTab projectId={projectId} />}
      </div>
    </div>
  );
}

// ── 개발 서버 ──

function ServersTab({ projectId }: { projectId?: string }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [editing, setEditing] = useState<Profile | 'new' | null>(null);
  const [openOut, setOpenOut] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ profile: Profile; c: Conflict } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Profile | null>(null);

  const load = useCallback(() => {
    api<{ profiles: Profile[] }>('/api/ops/devservers')
      .then((r) => setProfiles(projectId ? r.profiles.filter((p) => p.projectId === projectId) : r.profiles))
      .catch((e) => setError(apiError(e).message));
  }, [projectId]);

  useEffect(() => {
    load();
    api<Project[]>('/api/projects').then(setProjects).catch(() => {});
    const off = onWsMessage((m) => { if (m.type === 'ops.devservers' || m.type.startsWith('project.')) load(); });
    // Servers started outside the app (e.g. IntelliJ) emit no event: re-check ports periodically.
    const t = setInterval(load, 5000);
    return () => { off(); clearInterval(t); };
  }, [load]);

  const names = useMemo(() => Object.fromEntries(projects.map((p) => [p.id, p.name])), [projects]);

  async function act(p: Profile, action: 'start' | 'stop' | 'restart') {
    setError(null);
    setBusy(`${p.id}:${action}`);
    try {
      await api(`/api/ops/devservers/${p.id}/${action}`, { method: 'POST' });
      if (action !== 'stop') setOpenOut(p.id);
      load();
    } catch (e) {
      const { message, data } = apiError(e);
      if (data['conflict']) setConflict({ profile: p, c: data['conflict'] as Conflict });
      else setError(message);
    } finally { setBusy(null); }
  }

  async function killAndStart() {
    if (!conflict) return;
    setBusy('conflict');
    try {
      const r = await api<{ stopped: boolean }>('/api/ops/ports/kill', { method: 'POST', body: JSON.stringify({ port: conflict.c.port, pid: conflict.c.pid }) });
      if (!r.stopped) throw new Error(JSON.stringify({ error: '프로세스가 아직 종료되지 않았습니다' }));
      const p = conflict.profile;
      setConflict(null);
      await act(p, 'start');
    } catch (e) {
      setError(apiError(e).message);
      setConflict(null);
    } finally { setBusy(null); }
  }

  async function remove(p: Profile) {
    try { await api(`/api/ops/devservers/${p.id}`, { method: 'DELETE' }); setConfirmDelete(null); load(); }
    catch (e) { setError(apiError(e).message); }
  }

  if (!profiles && error) return <div className="text-[13px] text-red-300">{error}</div>;
  if (!profiles) return <SkeletonRegion label="실행 프로필을 불러오는 중"><SkeletonList rows={3} /></SkeletonRegion>;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <p className="text-[13px] text-zinc-400 flex-1">앱이 띄운 서버는 앱이 꺼질 때 함께 종료됩니다. 출력에 나온 오류는 오류 이슈로도 모입니다.</p>
        <button onClick={() => setEditing('new')} className="px-3 py-1.5 rounded-lg text-[13px] bg-violet-600 hover:bg-violet-500 text-white" disabled={projects.length === 0}>+ 실행 프로필</button>
      </div>
      {error && <p role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{error}</p>}
      {editing && (
        <ProfileForm projects={projectId ? projects.filter((p) => p.id === projectId) : projects} initial={editing === 'new' ? null : editing}
          onDone={() => { setEditing(null); load(); }} onCancel={() => setEditing(null)} />
      )}
      {profiles.length === 0 && !editing ? <Empty>실행 프로필이 없습니다. "+ 실행 프로필"에서 추천 명령을 골라 추가하세요.</Empty> : (
        <ul className="space-y-2" data-testid="profile-list">
          {profiles.map((p) => {
            const st = p.status.state;
            const live = st === 'running' || st === 'starting';
            const external = st === 'external';
            return (
              <li key={p.id} className="rounded-xl border border-zinc-800" data-testid="profile-row">
                <div className="flex items-center gap-3 px-4 py-2.5">
                  <StateDot state={st} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="text-[14px] text-zinc-100">{p.name}</span>
                      {!projectId && <span className="text-[12px] text-zinc-500">{names[p.projectId] ?? ''}</span>}
                      <span className={`text-[12px] ${st === 'crashed' ? 'text-red-300' : st === 'running' || external ? 'text-emerald-300' : 'text-zinc-500'}`} data-testid="profile-state">
                        {STATE_LABEL[st]}{st === 'crashed' && p.status.exitCode !== null ? ` (코드 ${p.status.exitCode})` : ''}
                      </span>
                      {p.port && <span className="text-[12px] text-zinc-400">:{p.port}</span>}
                    </div>
                    <div className="font-mono text-[12px] text-zinc-500 truncate" title={`${p.cwd}\n${p.command}`}>{p.command}</div>
                    {external && (
                      <div className="text-[12px] text-zinc-400 truncate" data-testid="external-info" title={p.status.external?.cmd ?? undefined}>
                        포트 {p.port}이(가) 열려 있습니다 (IntelliJ 등 앱 밖에서 실행) · PID {p.status.pid ?? '?'}{p.status.external?.name ? ` · ${p.status.external.name}` : ''}
                      </div>
                    )}
                  </div>
                  {external ? null : live ? (
                    <>
                      <Btn onClick={() => void act(p, 'restart')} disabled={!!busy}>재시작</Btn>
                      <Btn onClick={() => void act(p, 'stop')} disabled={!!busy}>{busy === `${p.id}:stop` ? '중지 중…' : '중지'}</Btn>
                    </>
                  ) : (
                    <Btn primary onClick={() => void act(p, 'start')} disabled={!!busy}>시작</Btn>
                  )}
                  <Btn onClick={() => setOpenOut(openOut === p.id ? null : p.id)} pressed={openOut === p.id}>출력</Btn>
                  <Btn onClick={() => setEditing(p)} disabled={live}>편집</Btn>
                  <Btn onClick={() => setConfirmDelete(p)}>삭제</Btn>
                </div>
                {openOut === p.id && (external
                  ? <p className="border-t border-zinc-800 px-4 py-3 text-[12px] text-zinc-500">앱 밖에서 실행 중인 서버라 로그는 해당 프로그램(IntelliJ 등)에서 확인해 주세요. 종료가 필요하면 "포트" 탭에서 할 수 있습니다.</p>
                  : <OutputPane id={p.id} live={live} />)}
              </li>
            );
          })}
        </ul>
      )}

      {conflict && (
        <ConfirmDialog title="포트가 이미 사용 중입니다" confirmLabel="그 프로세스 종료 후 시작" danger busy={busy === 'conflict'}
          onCancel={() => setConflict(null)} onConfirm={() => void killAndStart()}>
          <p>포트 <b>{conflict.c.port}</b>을(를) 다른 프로세스가 쓰고 있어 <b>{conflict.profile.name}</b>을(를) 시작할 수 없습니다.</p>
          <p className="font-mono text-[12px] text-zinc-400 break-all" data-testid="conflict-owner">PID {conflict.c.pid} · {conflict.c.name ?? '알 수 없음'}{conflict.c.owner ? ` · ${ownerText(conflict.c.owner)}` : ''}</p>
          {conflict.c.cmd && <p className="font-mono text-[12px] text-zinc-500 break-all">{conflict.c.cmd}</p>}
          <p className="text-amber-300">종료하면 그 프로세스의 저장되지 않은 작업이 사라질 수 있습니다.</p>
        </ConfirmDialog>
      )}
      {confirmDelete && (
        <ConfirmDialog title="실행 프로필 삭제" confirmLabel="삭제" danger onCancel={() => setConfirmDelete(null)} onConfirm={() => void remove(confirmDelete)}>
          <p><b>{confirmDelete.name}</b> 프로필을 지웁니다. 실행 중이면 먼저 중지합니다. 프로젝트 파일은 건드리지 않습니다.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function Btn({ children, onClick, disabled, primary, pressed }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; primary?: boolean; pressed?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-pressed={pressed}
      className={`px-2.5 py-1 rounded-md text-[13px] disabled:opacity-40 ${primary ? 'bg-emerald-700 hover:bg-emerald-600 text-white' : pressed ? 'bg-zinc-700 text-zinc-100' : 'border border-zinc-700 text-zinc-300 hover:bg-zinc-800'}`}>
      {children}
    </button>
  );
}

function OutputPane({ id, live }: { id: string; live: boolean }) {
  const [lines, setLines] = useState<{ seq: number; stream: 'out' | 'err'; text: string }[]>([]);
  const seq = useRef(0);
  const box = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let stop = false;
    seq.current = 0;
    setLines([]);
    const poll = async () => {
      try {
        const r = await api<{ seq: number; lines: { seq: number; stream: 'out' | 'err'; text: string }[] }>(`/api/ops/devservers/${id}/output?after=${seq.current}`);
        if (stop) return;
        if (r.lines.length) {
          seq.current = r.seq;
          setLines((prev) => [...prev, ...r.lines].slice(-3000));
        }
      } catch { /* ignore */ }
    };
    void poll();
    const t = setInterval(() => void poll(), live ? 1000 : 4000);
    return () => { stop = true; clearInterval(t); };
  }, [id, live]);

  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [lines]);

  async function clear() {
    await api(`/api/ops/devservers/${id}/output`, { method: 'DELETE' }).catch(() => {});
    setLines([]);
  }

  return (
    <div className="border-t border-zinc-800">
      <div className="flex items-center px-4 py-1 text-[12px] text-zinc-500">
        <span className="flex-1">최근 출력 {lines.length}줄</span>
        <button onClick={() => void clear()} className="hover:text-zinc-200">지우기</button>
      </div>
      <pre ref={box} className="max-h-[320px] overflow-auto px-4 pb-3 text-[12px] leading-[17px] font-mono whitespace-pre-wrap break-all" data-testid="devserver-output">
        {lines.length === 0 ? <span className="text-zinc-600">출력 없음</span> : lines.map((l) => (
          <div key={l.seq} className={l.stream === 'err' ? 'text-red-300' : /\b(ERROR|Exception)\b/.test(l.text) ? 'text-red-300' : /\bWARN/.test(l.text) ? 'text-amber-200' : 'text-zinc-300'}>{l.text}</div>
        ))}
      </pre>
    </div>
  );
}

function ProfileForm({ projects, initial, onDone, onCancel }: { projects: Project[]; initial: Profile | null; onDone: () => void; onCancel: () => void }) {
  const [projectId, setProjectId] = useState(initial?.projectId ?? projects[0]?.id ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [cwd, setCwd] = useState(initial?.cwd ?? '');
  const [command, setCommand] = useState(initial?.command ?? '');
  const [port, setPort] = useState(initial?.port ? String(initial.port) : '');
  const [env, setEnv] = useState(initial ? Object.entries(initial.env).map(([k, v]) => `${k}=${v}`).join('\n') : '');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [picked, setPicked] = useState<Suggestion | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    api<{ suggestions: Suggestion[] }>(`/api/ops/devservers/suggest?projectId=${projectId}`).then((r) => setSuggestions(r.suggestions)).catch(() => setSuggestions([]));
  }, [projectId]);

  function pick(s: Suggestion) {
    setName(s.name); setCwd(s.cwd); setCommand(s.command); setPort(s.port ? String(s.port) : ''); setPicked(s);
  }

  async function save() {
    setError(null);
    const envObj: Record<string, string> = {};
    for (const line of env.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const i = line.indexOf('=');
      if (i <= 0) { setError(`환경 변수 형식은 KEY=VALUE 입니다: ${line}`); return; }
      envObj[line.slice(0, i).trim()] = line.slice(i + 1);
    }
    const project = projects.find((p) => p.id === projectId);
    const body = { projectId, name, cwd: cwd || project?.rootPath || '.', command, port: port ? Number(port) : null, env: envObj };
    try {
      await api(initial ? `/api/ops/devservers/${initial.id}` : '/api/ops/devservers', { method: initial ? 'PUT' : 'POST', body: JSON.stringify(body) });
      onDone();
    } catch (e) { setError(apiError(e).message); }
  }

  const input = 'w-full px-2.5 py-1.5 rounded-md bg-zinc-950 border border-zinc-700 text-[13px] text-zinc-100';
  return (
    <div className="rounded-xl border border-violet-900/60 bg-zinc-950/40 p-4 space-y-3" data-testid="profile-form">
      <h3 className="text-[14px] font-semibold text-zinc-200">{initial ? '실행 프로필 편집' : '실행 프로필 추가'}</h3>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-[12px] text-zinc-400">프로젝트
          <select aria-label="프로젝트" className={input} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="block text-[12px] text-zinc-400">이름
          <input aria-label="이름" className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="web-api" />
        </label>
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5 items-center" data-testid="suggestions">
          <span className="text-[12px] text-zinc-500">추천:</span>
          {suggestions.map((s) => (
            <button key={`${s.cwd}|${s.command}`} onClick={() => pick(s)} className="px-2 py-0.5 rounded-md border border-zinc-700 text-[12px] text-zinc-300 hover:bg-zinc-800"
              title={`${s.command}${s.port && s.portSource ? `\n포트 ${s.port} · ${s.portSource}` : ''}`}>
              {s.name} · {s.stack}{s.port ? ` :${s.port}` : ''}
            </button>
          ))}
        </div>
      )}
      <label className="block text-[12px] text-zinc-400">실행 폴더 (비우면 프로젝트 루트, 상대 경로 가능)
        <input aria-label="실행 폴더" className={`${input} font-mono`} value={cwd} onChange={(e) => setCwd(e.target.value)} />
      </label>
      <label className="block text-[12px] text-zinc-400">명령
        <input aria-label="명령" className={`${input} font-mono`} value={command} onChange={(e) => setCommand(e.target.value)} placeholder="./mvnw spring-boot:run" />
      </label>
      <div className="grid grid-cols-[120px_1fr] gap-3">
        <label className="block text-[12px] text-zinc-400">포트
          <input aria-label="포트" className={input} value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} placeholder="6301" />
        </label>
        <label className="block text-[12px] text-zinc-400">환경 변수 (한 줄에 KEY=VALUE)
          <textarea aria-label="환경 변수" rows={2} className={`${input} font-mono`} value={env} onChange={(e) => setEnv(e.target.value)} />
        </label>
      </div>
      {picked?.port && picked.portSource && port === String(picked.port) && (
        <p className={`text-[12px] ${picked.portSource === '기본값 추정' ? 'text-amber-300' : 'text-emerald-300'}`} data-testid="port-source">
          {picked.portSource === '기본값 추정'
            ? `설정 파일에서 포트를 찾지 못해 기본값 ${picked.port}으로 추정했습니다. 실제 포트와 다르면 고쳐 주세요.`
            : `포트 ${picked.port}을(를) ${picked.portSource}에서 읽었습니다.`}
        </p>
      )}
      <p className="text-[12px] text-zinc-500">포트를 적으면 시작 전에 충돌을 검사하고, 그 포트가 열리면 "실행 중"으로 표시합니다.</p>
      {error && <p role="alert" className="text-[13px] text-red-300">{error}</p>}
      <div className="flex gap-2 justify-end">
        <button onClick={onCancel} className="px-3 py-1.5 rounded-lg text-[13px] border border-zinc-700 text-zinc-300 hover:bg-zinc-800">취소</button>
        <button onClick={() => void save()} disabled={!projectId || !name.trim() || !command.trim()} className="px-3 py-1.5 rounded-lg text-[13px] bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50">저장</button>
      </div>
    </div>
  );
}

// ── 포트 ──

function PortsTab({ projectId }: { projectId?: string }) {
  const [rows, setRows] = useState<PortRow[] | null>(null);
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [target, setTarget] = useState<PortRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api<{ ports: PortRow[] }>('/api/ops/ports').then((r) => setRows(r.ports)).catch(() => setRows([])).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function kill() {
    if (!target) return;
    setBusy(true);
    try {
      const r = await api<{ stopped: boolean }>('/api/ops/ports/kill', { method: 'POST', body: JSON.stringify({ port: target.port, pid: target.pid }) });
      setMsg(r.stopped ? { ok: true, text: `PID ${target.pid}(포트 ${target.port})를 종료했습니다` } : { ok: false, text: '종료 요청을 보냈지만 아직 살아 있습니다' });
      setTarget(null);
      load();
    } catch (e) {
      setMsg({ ok: false, text: apiError(e).message });
      setTarget(null);
    } finally { setBusy(false); }
  }

  const list = (rows ?? []).filter((r) => {
    if (projectId && !showAll && r.owner?.projectId !== projectId) return false;
    const n = q.trim().toLowerCase();
    return !n || `${r.port} ${r.pid} ${r.name ?? ''} ${r.cmd ?? ''} ${ownerText(r.owner)}`.toLowerCase().includes(n);
  });

  return (
    <div className="space-y-3" data-testid="ports-tab">
      <div className="flex items-center gap-3">
        <input aria-label="포트 검색" placeholder="포트, PID, 프로세스, 프로젝트" value={q} onChange={(e) => setQ(e.target.value)}
          className="px-2.5 py-1 rounded-md bg-zinc-950 border border-zinc-700 text-[13px] w-72" />
        {projectId && (
          <label className="flex items-center gap-1.5 text-[12px] text-zinc-400">
            <input type="checkbox" aria-label="전체 포트 보기" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            전체 포트 보기
          </label>
        )}
        <span className="text-[12px] text-zinc-500 flex-1">{rows ? `리스닝 포트 ${list.length}개${projectId && !showAll ? ` (이 프로젝트, 전체 ${rows.length}개)` : ''}` : ''}</span>
        <button onClick={load} disabled={loading} className="px-3 py-1 rounded-md text-[13px] border border-zinc-700 text-zinc-300 hover:bg-zinc-800 disabled:opacity-50">{loading ? '읽는 중…' : '새로고침'}</button>
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-[13px] ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</p>}
      {!rows ? <Empty>포트를 읽는 중…</Empty> : list.length === 0 ? <Empty>맞는 포트가 없습니다</Empty> : (
        <table className="w-full text-[13px]" data-testid="ports-table">
          <thead>
            <tr className="text-left text-zinc-500 border-b border-zinc-800">
              <th className="font-normal py-1.5">포트</th><th className="font-normal">주소</th><th className="font-normal">PID</th><th className="font-normal">프로세스</th><th className="font-normal">소속</th><th className="font-normal">명령줄</th><th />
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={`${r.address}|${r.port}|${r.pid}`} className="border-b border-zinc-800/60 text-zinc-300" data-testid="port-row">
                <td className="py-1 tabular-nums text-zinc-100">{r.port}</td>
                <td className="font-mono text-[12px] text-zinc-500">{r.address}</td>
                <td className="tabular-nums text-zinc-500">{r.pid || '—'}</td>
                <td className="max-w-[160px] truncate">{r.name ?? '—'}</td>
                <td className="text-zinc-400 max-w-[200px] truncate">{ownerText(r.owner)}</td>
                <td className="font-mono text-[12px] text-zinc-500 max-w-[360px] truncate" title={r.cmd ?? ''}>{r.cmd ?? ''}</td>
                <td className="text-right">
                  {r.protectedReason ? (
                    <span className="text-[12px] text-zinc-600" title={r.protectedReason}>보호됨 · {r.protectedReason}</span>
                  ) : (
                    <button onClick={() => setTarget(r)} disabled={r.pid <= 0} className="px-2 py-0.5 rounded-md text-[12px] border border-red-900 text-red-300 hover:bg-red-950 disabled:opacity-40">종료</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {target && (
        <ConfirmDialog title={`포트 ${target.port} 프로세스 종료`} confirmLabel="종료" danger busy={busy} onCancel={() => setTarget(null)} onConfirm={() => void kill()}>
          <p>PID <b>{target.pid}</b> · {target.name ?? '알 수 없음'}{target.owner ? ` · ${ownerText(target.owner)}` : ''}</p>
          {target.cmd && <p className="font-mono text-[12px] text-zinc-500 break-all">{target.cmd}</p>}
          <p className="text-amber-300">자식 프로세스까지 함께 종료합니다. 저장되지 않은 작업은 사라질 수 있습니다.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { onWsMessage } from '../../lib/ws';
import { apiError } from '../../lib/harness';
import { relativeTime } from '../../lib/format';
import { SkeletonRegion, SkeletonTable } from '../Skeleton';
import { Empty, PageHeader } from './common';

interface GitRepo {
  projectId: string; projectName: string; path: string; rel: string;
  branch: string | null; detached: boolean; upstream: string | null; ahead: number; behind: number;
  staged: number; unstaged: number; untracked: number; conflicts: number; stashes: number;
  lastCommit: { hash: string; subject: string; author: string; date: string } | null;
  remote: {
    name: string; url: string; host: string; provider: 'github' | 'gitlab' | 'bitbucket' | 'azure' | 'other';
    selfHosted: boolean; path: string; user: string | null; webUrl: string | null;
  } | null;
  identity: { name: string | null; email: string | null; scope: 'local' | 'global' | 'system' | 'worktree' | null };
  error: string | null; checkedAt: number;
}

const PROVIDER: Record<NonNullable<GitRepo['remote']>['provider'], { label: string; cls: string }> = {
  github: { label: 'GitHub', cls: 'bg-zinc-700 text-zinc-100' },
  gitlab: { label: 'GitLab', cls: 'bg-orange-950 text-orange-200' },
  bitbucket: { label: 'Bitbucket', cls: 'bg-sky-950 text-sky-200' },
  azure: { label: 'Azure DevOps', cls: 'bg-blue-950 text-blue-200' },
  other: { label: 'Git 서버', cls: 'bg-zinc-800 text-zinc-300' },
};
const SCOPE: Record<string, string> = { local: '이 저장소 설정', global: '전역 설정', system: '시스템 설정', worktree: '워크트리 설정' };

export function GitView() {
  const [repos, setRepos] = useState<GitRepo[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<string | null>(null);
  const [onlyDirty, setOnlyDirty] = useState(false);
  const [fetching, setFetching] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback((refresh: boolean) => {
    setLoading(true);
    api<{ repos: GitRepo[] }>(`/api/ops/git${refresh ? '?refresh=1' : ''}`).then((r) => setRepos(r.repos)).catch(() => setRepos([])).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load(true);
    const t = setInterval(() => load(true), 60_000);
    const off = onWsMessage((m) => { if (m.type === 'ops.git' || m.type.startsWith('project.')) load(false); });
    return () => { clearInterval(t); off(); };
  }, [load]);

  async function fetchRepo(r: GitRepo) {
    setFetching(r.path);
    setMsg(null);
    try {
      await api('/api/ops/git/fetch', { method: 'POST', body: JSON.stringify({ path: r.path }) });
      setMsg({ ok: true, text: `${r.projectName}${r.rel ? `/${r.rel}` : ''} fetch 완료` });
      load(false);
    } catch (e) { setMsg({ ok: false, text: apiError(e).message }); }
    finally { setFetching(null); }
  }

  const projects = useMemo(() => [...new Map((repos ?? []).map((r) => [r.projectId, r.projectName])).entries()], [repos]);
  const list = (repos ?? []).filter((r) => (!filter || r.projectId === filter) && (!onlyDirty || r.staged + r.unstaged + r.untracked + r.conflicts > 0 || r.ahead > 0));

  return (
    <div className="flex-1 h-full flex flex-col bg-zinc-900 overflow-hidden" data-testid="git-view">
      <PageHeader title="Git 현황" sub="프로젝트와 그 안의 저장소 상태(읽기 전용). 계정은 원격 주소에 적힌 아이디이고, 실제 로그인 정보(토큰)는 읽지 않습니다. fetch는 버튼을 눌렀을 때만 합니다."
        actions={<button onClick={() => load(true)} disabled={loading} className="btn border border-zinc-700 text-zinc-300 enabled:hover:bg-zinc-800">{loading ? '읽는 중…' : '새로고침'}</button>} />
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-5 space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip active={!filter} onClick={() => setFilter(null)}>전체</Chip>
          {projects.map(([id, name]) => <Chip key={id} active={filter === id} onClick={() => setFilter(id)}>{name}</Chip>)}
          <label className="ml-3 flex items-center gap-1.5 text-[14px] text-zinc-400">
            <input type="checkbox" checked={onlyDirty} onChange={(e) => setOnlyDirty(e.target.checked)} /> 변경·안 올린 커밋 있는 것만
          </label>
        </div>
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-[14px] ${msg.ok ? 'text-emerald-300' : 'text-red-300'}`}>{msg.text}</p>}
        {!repos ? <SkeletonRegion label="저장소를 읽는 중"><SkeletonTable rows={4} cols={7} /></SkeletonRegion> : list.length === 0 ? <Empty>{repos.length === 0 ? 'git 저장소가 있는 프로젝트가 없습니다' : '조건에 맞는 저장소가 없습니다'}</Empty> : (
          <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] lg:min-w-0 text-[14px]" data-testid="git-table">
            <thead>
              <tr className="text-left text-[13px] text-zinc-400 border-b border-zinc-800">
                <th className="font-medium py-2 pr-3">저장소</th><th className="font-medium py-2 px-3">원격 · 계정</th><th className="font-medium py-2 px-3">브랜치</th><th className="font-medium py-2 px-3">원격 대비</th>
                <th className="font-medium py-2 px-3">변경</th><th className="font-medium py-2 px-3">stash</th><th className="font-medium py-2 px-3">마지막 커밋</th><th />
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const changes = r.staged + r.unstaged + r.untracked + r.conflicts;
                return (
                  <tr key={r.path} className="border-b border-zinc-800/60 text-zinc-300 align-top" data-testid="git-row">
                    <td className="py-2.5 pr-3">
                      <div className="text-zinc-100">{r.projectName}{r.rel ? <span className="text-zinc-400"> / {r.rel}</span> : ''}</div>
                      <div className="text-[12px] text-zinc-500 font-mono truncate max-w-[300px]" title={r.path}>{r.path}</div>
                    </td>
                    <td className="py-2.5 px-3 text-[13px] max-w-[260px]" data-testid="git-remote">
                      {r.remote ? (
                        <>
                          <div className="flex items-center gap-1.5">
                            <span className={`badge ${PROVIDER[r.remote.provider].cls}`}>{PROVIDER[r.remote.provider].label}</span>
                            {r.remote.selfHosted && <span className="text-[12px] text-zinc-400" title={r.remote.host}>자체 서버 {r.remote.host}</span>}
                          </div>
                          <div className="truncate" title={r.remote.url}>
                            {r.remote.webUrl
                              ? <a href={r.remote.webUrl} target="_blank" rel="noreferrer" className="text-zinc-200 hover:underline">{r.remote.path}</a>
                              : <span className="text-zinc-200">{r.remote.path}</span>}
                            {r.remote.user && <span className="text-zinc-400"> · 계정 {r.remote.user}</span>}
                          </div>
                        </>
                      ) : <span className="text-zinc-500">원격 없음</span>}
                      <div className="text-[12px] text-zinc-400 truncate" data-testid="git-identity"
                        title="새 커밋에 기록되는 작성자 (git config user.name / user.email)">
                        커밋 작성자: {r.identity.email ? `${r.identity.name ?? ''} <${r.identity.email}>` : '설정 없음'}{r.identity.scope ? ` · ${SCOPE[r.identity.scope] ?? r.identity.scope}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[13px]">{r.detached ? <span className="text-amber-300">(detached)</span> : r.branch ?? '—'}</td>
                    <td className="py-2.5 px-3 text-[13px]">
                      {r.upstream ? (
                        <span title={r.upstream}>
                          <span className={r.ahead ? 'text-sky-300' : 'text-zinc-400'}>↑{r.ahead}</span>{' '}
                          <span className={r.behind ? 'text-amber-300' : 'text-zinc-400'}>↓{r.behind}</span>
                        </span>
                      ) : <span className="text-zinc-500">원격 없음</span>}
                    </td>
                    <td className="py-2.5 px-3 text-[13px]" data-testid="git-changes">
                      {r.error ? <span className="text-red-300">{r.error}</span> : changes === 0 ? <span className="text-emerald-400">깨끗함</span> : (
                        <span className="space-x-2">
                          {r.conflicts > 0 && <span className="text-red-300">충돌 {r.conflicts}</span>}
                          {r.staged > 0 && <span className="text-emerald-300">스테이징 {r.staged}</span>}
                          {r.unstaged > 0 && <span className="text-amber-300">수정 {r.unstaged}</span>}
                          {r.untracked > 0 && <span className="text-zinc-400">새 파일 {r.untracked}</span>}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-zinc-400">{r.stashes || '—'}</td>
                    <td className="py-2.5 px-3 max-w-[320px]">
                      {r.lastCommit ? (
                        <>
                          <div className="truncate" title={r.lastCommit.subject}>{r.lastCommit.subject}</div>
                          <div className="text-[12px] text-zinc-400">{r.lastCommit.hash} · {r.lastCommit.author} · {relativeTime(r.lastCommit.date)}</div>
                        </>
                      ) : <span className="text-zinc-500">커밋 없음</span>}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button onClick={() => void fetchRepo(r)} disabled={fetching === r.path || !r.upstream}
                        title={r.upstream ? 'git fetch --all --prune' : '원격이 없습니다'}
                        className="btn btn-sm border border-zinc-700 text-zinc-300 enabled:hover:bg-zinc-800">
                        {fetching === r.path ? 'fetch 중…' : 'fetch'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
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

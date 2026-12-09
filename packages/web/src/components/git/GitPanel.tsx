import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { layoutGraph } from '../../lib/git-graph';
import { AccountsDialog } from './AccountsDialog';
import { BranchPopup } from './BranchPopup';
import { DiffView } from './DiffView';
import { InitDialog } from './InitDialog';
import { PullDialog } from './PullDialog';
import { PushDialog } from './PushDialog';
import { btnPlain, btnPrimary, errText, inputCls, onRepoChanged, post } from './common';
import { Skeleton, SkeletonLines, SkeletonRegion } from '../Skeleton';
import {
  STATUS_LABEL, q, splitPath,
  type ActionResult, type BranchList, type ChangeFile, type CommitDetail, type FileContents, type LogCommit, type RepoState,
} from './types';

interface Props { projectId: string }

const ROW_H = 26;
const LANE_W = 14;
const LANE_COLORS = ['#60a5fa', '#34d399', '#f472b6', '#fbbf24', '#a78bfa', '#f87171', '#2dd4bf'];

/** Project Git tab: repositories of the project, branch, fetch/pull/push dialogs, changes, history, accounts. User-pressed actions only. */
export function GitPanel({ projectId }: Props) {
  const [repos, setRepos] = useState<RepoState[] | null>(null);
  const [repoPath, setRepoPath] = useState<string | null>(() => localStorage.getItem(`git-repo:${projectId}`));
  const [mode, setMode] = useState<'changes' | 'log'>('changes');
  const [error, setError] = useState<string | null>(null);
  const [popup, setPopup] = useState<'branch' | 'push' | 'pull' | 'accounts' | 'init' | null>(null);
  const [fetching, setFetching] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [reload, setReload] = useState(0);

  // Bumped by every load and every patch from an action: a rescan answered after a newer action result is dropped.
  const seq = useRef(0);
  const loadRepos = useCallback(async () => {
    const my = ++seq.current;
    try {
      const r = await api<{ repos: RepoState[] }>('/api/ops/git?refresh=1');
      const mine = r.repos.filter((x) => x.projectId === projectId);
      if (my !== seq.current) { setRepos((cur) => cur ?? mine); return; }
      setRepos(mine);
      setRepoPath((cur) => (cur && mine.some((m) => m.path === cur) ? cur : mine[0]?.path ?? null));
      setError(null);
    } catch (e) { setError(errText(e)); }
  }, [projectId]);

  useEffect(() => { void loadRepos(); }, [loadRepos]);
  useEffect(() => { if (repoPath) localStorage.setItem(`git-repo:${projectId}`, repoPath); }, [repoPath, projectId]);

  const repo = repos?.find((r) => r.path === repoPath) ?? null;
  const patch = useCallback((r: RepoState) => {
    seq.current++;
    setRepos((all) => all?.map((x) => (x.path === r.path ? r : x)) ?? all);
  }, []);
  const stamp = useCallback(() => seq.current, []);
  const patchRead = useCallback((r: RepoState, since: number) => {
    if (since !== seq.current) return;
    setRepos((all) => all?.map((x) => (x.path === r.path ? r : x)) ?? all);
  }, []);
  // A branch switch / pull / push done from the header chip: take its fresh state and reload the lists.
  useEffect(() => onRepoChanged((r) => {
    if (r.projectId !== projectId) return;
    patch(r);
    setReload((n) => n + 1);
  }), [projectId, patch]);

  const fetchRepos = async (targets: RepoState[]) => {
    setFetching(true); setNote(null);
    const lines: string[] = [];
    let ok = true;
    for (const t of targets) {
      try {
        const r = await post<{ repo: RepoState }>('/api/ops/git/fetch', { path: t.path });
        patch(r.repo);
        lines.push(`${t.rel || '(루트)'} ↑${r.repo.ahead} ↓${r.repo.behind}`);
      } catch (e) { ok = false; lines.push(`${t.rel || '(루트)'}: ${errText(e)}`); }
    }
    setNote({ ok, text: `fetch 완료 · ${lines.join(' / ')}` });
    setFetching(false);
    setReload((n) => n + 1);
  };

  const done = (r: ActionResult, label: string) => {
    patch(r.repo); setPopup(null);
    setNote({ ok: true, text: `${label} 완료${r.output ? ` — ${r.output.split('\n').slice(-1)[0]}` : ''}` });
    setReload((n) => n + 1);
  };

  const operate = async (action: 'abort' | 'continue') => {
    if (!repo) return;
    if (action === 'abort' && !window.confirm(`진행 중인 ${repo.operation}을(를) 취소하고 이전 상태로 돌아갈까요?`)) return;
    try { done(await post<ActionResult>('/api/ops/git/operation', { path: repo.path, action }), action === 'abort' ? '취소' : '계속'); }
    catch (e) { setNote({ ok: false, text: errText(e) }); }
  };

  if (error && !repos) return <div className="px-4 md:px-6 py-5 text-red-300 text-[14px]">{error}</div>;
  if (!repos) {
    return (
      <SkeletonRegion label="Git 상태를 불러오는 중" className="px-4 md:px-6 py-5 space-y-4">
        <div className="flex items-center gap-3"><Skeleton className="h-7 w-32" /><Skeleton className="h-7 w-20" /><Skeleton className="h-7 w-20" /></div>
        <SkeletonLines lines={6} />
      </SkeletonRegion>
    );
  }
  if (repos.length === 0 || !repo) {
    return (
      <div className="px-4 md:px-6 py-5 text-[15px] text-zinc-300 flex flex-col gap-3 items-start" data-testid="git-empty">
        <div>이 프로젝트에서 Git 저장소를 찾지 못했습니다. (프로젝트 루트와 그 아래 두 단계 폴더까지 찾습니다)</div>
        <button className={btnPrimary} onClick={() => setPopup('init')}>Git 저장소 만들기</button>
        {popup === 'init' && <InitDialog projectId={projectId} onClose={() => setPopup(null)} onDone={() => { setPopup(null); void loadRepos(); }} />}
      </div>
    );
  }

  const upstreamText = repo.upstream ?? null;
  const idText = repo.identity.email ? `${repo.identity.name ?? ''} <${repo.identity.email}>` : '작성자 미설정';
  const canFetch = !!(repo.remote || repo.upstream);

  return (
    <div className="h-full flex flex-col" data-testid="git-panel">
      {repos.length > 1 && (
        <div className="flex items-center gap-1.5 px-4 h-10 border-b border-zinc-800 overflow-x-auto no-scrollbar shrink-0" data-testid="repo-bar">
          {repos.map((r) => {
            const dirty = r.staged + r.unstaged + r.untracked + r.conflicts;
            return (
              <button key={r.path} onClick={() => setRepoPath(r.path)} data-testid={`repo-chip-${r.rel || 'root'}`}
                className={`flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[13px] shrink-0 ${r.path === repo.path ? 'border-blue-500 bg-zinc-800 text-zinc-100' : 'border-zinc-700 text-zinc-400 hover:text-zinc-200'}`}>
                <span className="font-medium">{r.rel || '(루트)'}</span>
                <span className="text-zinc-400">⎇ {r.branch ?? '-'}</span>
                {dirty > 0 && <span className="text-amber-300">●{dirty}</span>}
                {r.ahead > 0 && <span>↑{r.ahead}</span>}
                {r.behind > 0 && <span>↓{r.behind}</span>}
                {r.operation && <span className="text-red-300">{r.operation}</span>}
              </button>
            );
          })}
          <button disabled={fetching} onClick={() => void fetchRepos(repos.filter((r) => r.remote || r.upstream))} className="btn btn-sm text-zinc-400 hover:text-zinc-100" title="원격이 있는 모든 저장소를 fetch">전체 fetch</button>
          <button onClick={() => setPopup('init')} className="btn btn-sm text-zinc-400 hover:text-zinc-100">＋ 저장소</button>
        </div>
      )}
      <div className="flex items-center gap-x-3 gap-y-2 px-4 min-h-12 py-2 border-b border-zinc-800 text-[14px] shrink-0 flex-wrap">
        <div className="relative">
          <button onClick={() => setPopup(popup === 'branch' ? null : 'branch')} data-testid="branch-button" data-branch-toggle="panel"
            className="btn bg-zinc-800 hover:bg-zinc-700 text-zinc-100" title="브랜치 전환·생성·삭제">
            ⎇ {repo.branch ?? (repo.detached ? '(detached)' : '(브랜치 없음)')} <span className="text-zinc-400">▾</span>
          </button>
          {popup === 'branch' && <BranchPopup repo={repo} onClose={() => setPopup(null)} onChanged={(r) => { patch(r.repo); setReload((n) => n + 1); }} />}
        </div>
        <span className="text-zinc-400" data-testid="tracking" title={upstreamText ? `풀·푸시 기본 대상: ${upstreamText}` : '추적하는 원격 브랜치가 없습니다'}>
          {upstreamText ? <>→ {upstreamText} · ↑{repo.ahead} ↓{repo.behind}</> : '→ 추적 대상 없음'}
        </span>
        {repo.remote && <span className="text-zinc-500 text-[13px] truncate min-w-0 max-w-full md:max-w-[260px]" title={repo.remote.url}>{repo.remote.url}</span>}
        {repo.error && <span className="text-red-300 min-w-0 break-all">{repo.error}</span>}
        <div className="flex flex-wrap gap-2">
          <button disabled={!canFetch || fetching} onClick={() => void fetchRepos([repo])} title={canFetch ? '원격에서 가져오기 (fetch --all --prune)' : '원격 저장소가 없습니다'} className={btnPlain}>{fetching ? 'fetch 중…' : 'fetch'}</button>
          <button onClick={() => setPopup('pull')} data-testid="open-pull" className={btnPlain} title="원격 브랜치를 골라 받기">풀… {repo.behind > 0 ? `↓${repo.behind}` : ''}</button>
          <button onClick={() => setPopup('push')} data-testid="open-push" className={btnPlain} title="나갈 커밋을 확인하고 푸시">푸시… {repo.ahead > 0 ? `↑${repo.ahead}` : ''}</button>
        </div>
        <button onClick={() => setPopup('accounts')} data-testid="identity" className="min-h-9 md:min-h-0 text-[13px] text-zinc-400 hover:text-zinc-100 truncate min-w-0 max-w-full md:max-w-[300px]" title="커밋 작성자·로그인 계정 설정">
          ✎ {idText} · {repo.identity.scope === 'local' ? '이 저장소' : repo.identity.scope ? '전역' : ''}
        </button>
        {repos.length === 1 && <button onClick={() => setPopup('init')} className="btn btn-sm text-zinc-400 hover:text-zinc-100">＋ 저장소</button>}
        <div className="ml-auto segmented">
          {(['changes', 'log'] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)}
              className={mode === m ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'}>
              {m === 'changes' ? '변경' : '로그'}
            </button>
          ))}
        </div>
      </div>
      {note && <div className={`px-4 py-2 text-[13px] border-b border-zinc-800 ${note.ok ? 'text-zinc-400' : 'text-red-300'}`} role="status" data-testid="git-note">{note.text}</div>}
      {repo.operation && (
        <div className="px-4 py-2 border-b border-red-900 bg-red-950/40 text-[14px] text-red-200 flex flex-wrap md:flex-nowrap items-center gap-3" data-testid="operation-banner">
          <span>{repo.operation} 진행 중{repo.conflicts > 0 ? ` — 충돌 파일 ${repo.conflicts}개` : ' — 충돌을 모두 해결했습니다'}</span>
          {repo.operation === 'merge' && <span className="text-red-300/70">충돌을 해결하면 변경 탭에서 커밋해 merge를 끝냅니다</span>}
          {repo.operation === 'rebase' && <button className={`${btnPlain} btn-sm`} disabled={repo.conflicts > 0} onClick={() => void operate('continue')}>계속</button>}
          <button className={`${btnPlain} btn-sm`} onClick={() => void operate('abort')} data-testid="operation-abort">취소(abort)</button>
        </div>
      )}
      <div className="flex-1 overflow-hidden">
        {mode === 'changes'
          ? <ChangesView repo={repo} reload={reload} onRepo={patch} onRead={patchRead} stamp={stamp} onPush={() => setPopup('push')} />
          : <LogView repo={repo} reload={reload} />}
      </div>
      {popup === 'push' && <PushDialog repo={repo} onClose={() => setPopup(null)} onDone={(r) => done(r, '푸시')} />}
      {popup === 'pull' && <PullDialog repo={repo} onClose={() => setPopup(null)} onDone={(r) => done(r, '풀')}
        onConflict={(m) => { setPopup(null); setNote({ ok: false, text: m }); void loadRepos(); setReload((n) => n + 1); }} />}
      {popup === 'accounts' && <AccountsDialog repos={repos} repo={repo} onClose={() => setPopup(null)} onChanged={(rs) => { setRepos(rs); }} />}
      {popup === 'init' && <InitDialog projectId={projectId} onClose={() => setPopup(null)} onDone={() => { setPopup(null); void loadRepos(); }} />}
    </div>
  );
}

function ChangesView({ repo, reload, onRepo, onRead, stamp, onPush }: {
  repo: RepoState; reload: number; onRepo: (r: RepoState) => void;
  /** A plain re-read: applied only if no action result arrived since `stamp()` was taken. */
  onRead: (r: RepoState, since: number) => void; stamp: () => number; onPush: () => void;
}) {
  const [files, setFiles] = useState<ChangeFile[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const [diff, setDiff] = useState<FileContents | null>(null);
  const [diffErr, setDiffErr] = useState<string | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [output, setOutput] = useState<{ ok: boolean; text: string } | null>(null);
  // phone only: list or diff (md and up show both side by side)
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>('list');

  const latest = useRef(repo.path);
  latest.current = repo.path;
  const load = useCallback(async () => {
    const asked = repo.path;
    const since = stamp();
    try {
      const r = await api<{ repo: RepoState; files: ChangeFile[]; mergeMessage: string | null }>(`/api/ops/git/changes?path=${q(asked)}`);
      if (latest.current !== asked) return; // the user already moved to another repository
      setFiles(r.files);
      if (r.mergeMessage) setMessage((m) => m || r.mergeMessage!); // git's prepared merge message
      setChecked((cur) => {
        const known = new Set(r.files.map((f) => f.path));
        const next = new Set([...cur].filter((p) => known.has(p)));
        return cur.size === 0 ? known : next;
      });
      setActive((a) => (a && r.files.some((f) => f.path === a) ? a : null));
      onRead(r.repo, since);
    } catch (e) { setOutput({ ok: false, text: errText(e) }); }
  }, [repo.path, onRead, stamp]);

  useEffect(() => { setFiles([]); setChecked(new Set()); setActive(null); setOutput(null); }, [repo.path]);
  useEffect(() => { void load(); }, [load, reload]);

  useEffect(() => {
    if (!active) { setDiff(null); return; }
    let live = true;
    setDiffLoading(true); setDiffErr(null);
    api<FileContents>(`/api/ops/git/file?path=${q(repo.path)}&file=${q(active)}`)
      .then((d) => { if (live) setDiff(d); })
      .catch((e) => { if (live) setDiffErr(errText(e)); })
      .finally(() => { if (live) setDiffLoading(false); });
    return () => { live = false; };
  }, [active, repo.path, reload]);

  const run = async (label: string, fn: () => Promise<ActionResult>) => {
    setBusy(label); setOutput(null);
    try {
      const r = await fn();
      onRepo(r.repo);
      setOutput({ ok: true, text: r.output || `${label} 완료` });
      return true;
    } catch (e) { setOutput({ ok: false, text: errText(e) }); return false; }
    finally { setBusy(null); await load(); }
  };

  const doCommit = async (push: boolean) => {
    const ok = await run('커밋', () => post<ActionResult>('/api/ops/git/commit', { path: repo.path, files: [...checked], message, push: false }));
    if (ok) { setMessage(''); setChecked(new Set()); if (push) onPush(); }
  };
  const resolve = async (file: string, side: 'ours' | 'theirs' | 'mark') => {
    await run('충돌 해결', () => post<ActionResult>('/api/ops/git/resolve', { path: repo.path, file, side }));
  };
  const activeFile = files.find((f) => f.path === active);
  // in a rebase the sides swap: "ours" is the branch being rebased onto
  const oursLabel = repo.operation === 'rebase' ? '받은 쪽 쓰기' : '내 쪽 쓰기';
  const theirsLabel = repo.operation === 'rebase' ? '내 커밋 쪽 쓰기' : '받은 쪽 쓰기';

  const allChecked = files.length > 0 && files.every((f) => checked.has(f.path));
  const canCommit = !busy && (checked.size > 0 || repo.operation === 'merge') && message.trim().length > 0;

  return (
    <div className="h-full flex flex-col md:flex-row">
      <div className={`${phonePane === 'detail' ? 'hidden md:flex' : 'flex'} flex-1 min-h-0 md:flex-none w-full md:w-[340px] shrink-0 md:border-r border-zinc-800 flex-col`}>
        <div className="flex items-center gap-2 px-3 h-10 text-[13px] text-zinc-400 border-b border-zinc-800 shrink-0">
          <input type="checkbox" checked={allChecked} onChange={() => setChecked(allChecked ? new Set() : new Set(files.map((f) => f.path)))} aria-label="전체 선택" />
          <span>변경 {files.length}개 · 선택 {checked.size}개</span>
          <button className="ml-auto -mr-1 btn btn-sm hover:text-zinc-200" onClick={() => void load()}>새로고침</button>
        </div>
        <div className="flex-1 overflow-auto">
          {files.length === 0 && <div className="p-3 text-[14px] text-zinc-400">변경된 파일이 없습니다.</div>}
          {files.map((f) => {
            const st = STATUS_LABEL[f.status];
            const { name, dir } = splitPath(f.path);
            return (
              <div key={f.path} onClick={() => { setActive(f.path); setPhonePane('detail'); }}
                className={`flex items-center gap-2 px-3 py-2.5 md:py-1.5 min-w-0 text-[14px] cursor-pointer ${active === f.path ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
                <input type="checkbox" checked={checked.has(f.path)} onClick={(e) => e.stopPropagation()}
                  onChange={() => setChecked((c) => { const n = new Set(c); if (n.has(f.path)) n.delete(f.path); else n.add(f.path); return n; })} />
                <span className={`w-4 font-mono ${st.cls}`} title={st.label}>{st.letter}</span>
                <span className="truncate text-zinc-100">{name}</span>
                <span className="truncate text-zinc-400 text-[13px]">{dir}</span>
              </div>
            );
          })}
        </div>
        <div className="border-t border-zinc-800 p-3 flex flex-col gap-2">
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder="커밋 메시지"
            className="field w-full bg-zinc-900 resize-none" />
          <div className="flex gap-2 flex-wrap">
            <button disabled={!canCommit} onClick={() => void doCommit(false)} className="btn bg-blue-600">커밋</button>
            <button disabled={!canCommit} onClick={() => void doCommit(true)} className="btn bg-blue-700" title="커밋한 뒤 푸시 창을 엽니다">커밋 후 푸시…</button>
          </div>
          {busy && <div className="text-[13px] text-zinc-400">{busy} 중…</div>}
          {output && <pre className={`text-[13px] whitespace-pre-wrap max-h-28 overflow-auto ${output.ok ? 'text-zinc-400' : 'text-red-300'}`}>{output.text}</pre>}
        </div>
      </div>
      <div className={`${phonePane === 'detail' ? 'flex' : 'hidden md:flex'} flex-1 min-h-0 min-w-0 overflow-hidden flex-col`}>
        <div className="md:hidden flex items-center px-2 h-11 border-b border-zinc-800 shrink-0">
          <button className="btn btn-sm btn-ghost" onClick={() => setPhonePane('list')}>← 목록</button>
        </div>
        {activeFile?.status === 'conflict' && (
          <div className="flex flex-wrap md:flex-nowrap items-center gap-2 px-3 py-2 md:py-0 md:h-10 border-b border-zinc-800 text-[14px] shrink-0" data-testid="conflict-bar">
            <span className="text-red-300">충돌 파일</span>
            <button className={`${btnPlain} btn-sm`} disabled={!!busy} onClick={() => void resolve(activeFile.path, 'ours')}>{oursLabel}</button>
            <button className={`${btnPlain} btn-sm`} disabled={!!busy} onClick={() => void resolve(activeFile.path, 'theirs')}>{theirsLabel}</button>
            <button className={`${btnPlain} btn-sm`} disabled={!!busy} onClick={() => void resolve(activeFile.path, 'mark')} title="편집기에서 충돌 표시를 지운 파일을 해결된 것으로 표시">직접 고침 → 해결됨</button>
          </div>
        )}
        <div className="flex-1 overflow-hidden">
          <DiffView data={diff} loading={diffLoading} error={diffErr} leftLabel="HEAD" rightLabel="작업 폴더" />
        </div>
      </div>
    </div>
  );
}

function LogView({ repo, reload }: { repo: RepoState; reload: number }) {
  const [commits, setCommits] = useState<LogCommit[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<FileContents | null>(null);
  const [diffErr, setDiffErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [refFilter, setRefFilter] = useState('');
  const [search, setSearch] = useState('');
  const [author, setAuthor] = useState('');
  const [applied, setApplied] = useState({ search: '', author: '' });
  const [refs, setRefs] = useState<BranchList | null>(null);
  // phone only: commit list or commit detail (md and up show both side by side)
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>('list');

  useEffect(() => {
    api<BranchList>(`/api/ops/git/branches?path=${q(repo.path)}`).then(setRefs).catch(() => undefined);
  }, [repo.path, reload]);
  useEffect(() => { setRefFilter(''); }, [repo.path]);

  const loadMore = useCallback(async (skip: number) => {
    try {
      const filt = `${refFilter ? `&ref=${q(refFilter)}` : ''}${applied.search ? `&search=${q(applied.search)}` : ''}${applied.author ? `&author=${q(applied.author)}` : ''}`;
      const r = await api<{ commits: LogCommit[]; hasMore: boolean }>(`/api/ops/git/log?path=${q(repo.path)}&limit=100&skip=${skip}${filt}`);
      setCommits((c) => (skip === 0 ? r.commits : [...c, ...r.commits]));
      setHasMore(r.hasMore);
      setErr(null);
    } catch (e) { setErr(errText(e)); }
  }, [repo.path, refFilter, applied]);

  useEffect(() => { setCommits([]); setSelected(null); void loadMore(0); }, [loadMore, reload]);

  useEffect(() => {
    setDetail(null); setFile(null); setDiff(null);
    if (!selected) return;
    let live = true;
    api<CommitDetail>(`/api/ops/git/commit?path=${q(repo.path)}&hash=${q(selected)}`).then((d) => { if (live) setDetail(d); }).catch((e) => { if (live) setErr(errText(e)); });
    return () => { live = false; };
  }, [selected, repo.path]);

  useEffect(() => {
    setDiff(null); setDiffErr(null);
    if (!selected || !file) return;
    let live = true;
    api<FileContents>(`/api/ops/git/file?path=${q(repo.path)}&commit=${q(selected)}&file=${q(file)}`).then((d) => { if (live) setDiff(d); }).catch((e) => { if (live) setDiffErr(errText(e)); });
    return () => { live = false; };
  }, [selected, file, repo.path]);

  const rows = useMemo(() => layoutGraph(commits), [commits]);
  const maxW = Math.max(1, ...rows.map((r) => r.width));
  const gw = maxW * LANE_W + 8;
  const x = (lane: number) => lane * LANE_W + LANE_W / 2 + 2;
  const color = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length];

  return (
    <div className="h-full flex flex-col md:flex-row">
      <div className={`${phonePane === 'detail' ? 'hidden md:flex' : 'flex'} flex-1 min-h-0 md:flex-none w-full md:w-[48%] md:border-r border-zinc-800 flex-col min-w-0`}>
      <div className="flex flex-wrap md:flex-nowrap items-center gap-1.5 px-3 py-1.5 md:py-0 min-h-10 md:h-10 border-b border-zinc-800 shrink-0 text-[13px]" data-testid="log-filters">
        <select aria-label="브랜치 필터" value={refFilter} onChange={(e) => setRefFilter(e.target.value)} className={`${inputCls} field-sm max-w-[130px]`}>
          <option value="">모든 브랜치</option>
          {refs?.local.map((b) => <option key={`l${b.name}`} value={b.name}>{b.name}</option>)}
          {refs?.remote.map((b) => <option key={`r${b.name}`} value={b.name}>{b.name}</option>)}
        </select>
        <input aria-label="커밋 검색" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setApplied({ search: search.trim(), author: author.trim() }); }} placeholder="메시지 검색" className={`${inputCls} field-sm flex-1 min-w-0`} />
        <input aria-label="작성자 필터" value={author} onChange={(e) => setAuthor(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') setApplied({ search: search.trim(), author: author.trim() }); }} placeholder="작성자" className={`${inputCls} field-sm w-24`} />
        <button className={`${btnPlain} btn-sm`} onClick={() => setApplied({ search: search.trim(), author: author.trim() })}>검색</button>
      </div>
      <div className="flex-1 overflow-auto">
        {err && <div className="px-3 py-2 text-red-300 text-[13px]">{err}</div>}
        {commits.length === 0 && !err && <div className="p-3 text-[14px] text-zinc-400">커밋이 없습니다.</div>}
        {commits.map((c, i) => {
          const g = rows[i]!;
          return (
            <div key={c.hash} onClick={() => { setSelected(c.hash); setPhonePane('detail'); }}
              className={`flex items-center text-[14px] cursor-pointer ${selected === c.hash ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`} style={{ height: ROW_H }}>
              <svg width={gw} height={ROW_H} className="shrink-0">
                {g.top.map((e, k) => <line key={`t${k}`} x1={x(e.from)} y1={0} x2={x(e.to)} y2={ROW_H / 2} stroke={color(e.lane)} strokeWidth={1.5} />)}
                {g.bottom.map((e, k) => <line key={`b${k}`} x1={x(e.from)} y1={ROW_H / 2} x2={x(e.to)} y2={ROW_H} stroke={color(e.lane)} strokeWidth={1.5} />)}
                <circle cx={x(g.col)} cy={ROW_H / 2} r={4} fill={color(g.col)} />
              </svg>
              {c.refs.map((r) => <span key={r} className={`badge mr-1 ${refStyle(r)}`}>{r.replace('HEAD -> ', '⎇ ').replace('tag: ', '🏷 ')}</span>)}
              <span className="truncate text-zinc-100">{c.subject}</span>
              <span className="ml-auto pl-2 pr-2 text-[13px] text-zinc-400 shrink-0">{c.author} · {c.date.slice(0, 10)}</span>
            </div>
          );
        })}
        {hasMore && <button className="m-2 btn btn-sm text-zinc-400 hover:text-zinc-200" onClick={() => void loadMore(commits.length)}>더 보기</button>}
      </div>
      </div>
      <div className={`${phonePane === 'detail' ? 'flex' : 'hidden md:flex'} flex-1 min-h-0 min-w-0 flex-col overflow-hidden`}>
        <div className="md:hidden flex items-center px-2 h-11 border-b border-zinc-800 shrink-0">
          <button className="btn btn-sm btn-ghost" onClick={() => setPhonePane('list')}>← 목록</button>
        </div>
        {detail ? (
          <div className="max-h-[40%] overflow-auto border-b border-zinc-800 p-3 text-[14px]">
            <div className="text-zinc-100 font-medium whitespace-pre-wrap">{detail.message}</div>
            <div className="text-zinc-400 text-[13px] mt-1 mb-2">{detail.short} · {detail.author} · {detail.date}</div>
            {detail.files.map((f) => {
              const st = STATUS_LABEL[f.status];
              return (
                <div key={f.path} onClick={() => setFile(f.path)} className={`flex gap-2 px-1.5 py-1 rounded cursor-pointer ${file === f.path ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
                  <span className={`w-4 font-mono ${st.cls}`}>{st.letter}</span><span className="truncate">{f.path}</span>
                </div>
              );
            })}
          </div>
        ) : <div className="p-3 text-[14px] text-zinc-400">왼쪽에서 커밋을 고르세요.</div>}
        <div className="flex-1 overflow-hidden">
          <DiffView data={diff} error={diffErr} leftLabel="이전" rightLabel="이 커밋" empty="변경 파일을 고르면 diff를 보여줍니다" />
        </div>
      </div>
    </div>
  );
}

/** Badge colour: HEAD / local branch / remote branch / tag. */
function refStyle(ref: string): string {
  if (ref.startsWith('HEAD')) return 'bg-emerald-800 text-emerald-100';
  if (ref.startsWith('tag: ')) return 'bg-amber-800 text-amber-100';
  if (ref.includes('/')) return 'bg-zinc-700 text-zinc-300';
  return 'bg-blue-800 text-blue-100';
}

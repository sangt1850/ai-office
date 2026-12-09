import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { onWsMessage } from '../../lib/ws';
import { useAppStore } from '../../stores/app';
import { BranchPopup } from './BranchPopup';
import { PullDialog } from './PullDialog';
import { PushDialog } from './PushDialog';
import { emitRepoChanged } from './common';
import type { ActionResult, RepoState } from './types';

/** The repo the Git tab last showed for this project, else the root repo, else the first one. */
function pickRepo(projectId: string, repos: RepoState[]): RepoState | null {
  const saved = localStorage.getItem(`git-repo:${projectId}`);
  return repos.find((r) => r.path === saved) ?? repos.find((r) => r.rel === '') ?? repos[0] ?? null;
}

/** Current branch chip in the project header, with the IntelliJ-style branch popup (switch, create, pull, commit, push). */
export function ProjectBranch({ projectId }: { projectId: string }) {
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const [repos, setRepos] = useState<RepoState[] | null>(null);
  const [popup, setPopup] = useState<'branch' | 'pull' | 'push' | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  // Bumped by every load and every local patch: a load answered after a newer change is dropped.
  const seq = useRef(0);
  const chipRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    const my = ++seq.current;
    try {
      let mine = (await api<{ repos: RepoState[] }>('/api/ops/git')).repos.filter((x) => x.projectId === projectId);
      // A project added since the server's last scan is not in its cache yet: rescan once.
      if (mine.length === 0) mine = (await api<{ repos: RepoState[] }>('/api/ops/git?refresh=1')).repos.filter((x) => x.projectId === projectId);
      if (my === seq.current) setRepos(mine);
    } catch { if (my === seq.current) setRepos([]); }
  }, [projectId]);

  useEffect(() => {
    setRepos(null); setPopup(null); setNote(null);
    void load();
    return onWsMessage((msg) => { if (msg.type === 'ops.git' && msg['projectId'] === projectId) void load(); });
  }, [projectId, load]);

  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

  const repo = repos ? pickRepo(projectId, repos) : null;
  if (!repo) return null;

  const patch = (r: RepoState) => {
    seq.current++;
    setRepos((all) => all?.map((x) => (x.path === r.path ? r : x)) ?? all);
    emitRepoChanged(r);
  };
  const done = (r: ActionResult, label: string) => {
    patch(r.repo); setPopup(null);
    setNote({ ok: true, text: `${label} 완료` });
  };
  const label = repo.branch ?? (repo.detached ? '(detached)' : '(브랜치 없음)');
  const dirty = repo.staged + repo.unstaged + repo.untracked + repo.conflicts;

  return (
    <div className="relative self-center shrink-0 flex items-center gap-2">
      {note && (
        <button role={note.ok ? 'status' : 'alert'} onClick={() => setNote(null)} title="닫기"
          className={`text-[13px] truncate max-w-[260px] ${note.ok ? 'text-emerald-300' : 'text-red-300'}`}>{note.text}</button>
      )}
      <button ref={chipRef} data-testid="header-branch" data-branch-toggle="header" onClick={() => setPopup(popup === 'branch' ? null : 'branch')}
        aria-haspopup="dialog" aria-expanded={popup === 'branch'}
        title={`${repo.rel ? `${repo.rel} 저장소 · ` : ''}브랜치 전환·생성, 풀·커밋·푸시`}
        className="btn btn-sm gap-1.5 text-zinc-200 hover:bg-zinc-800 max-w-[150px] md:max-w-[240px]">
        <span className="text-zinc-400">⎇</span>
        {repo.rel && <span className="text-zinc-500 truncate max-w-[70px]">{repo.rel}/</span>}
        <span className="truncate font-medium" data-testid="header-branch-name">{label}</span>
        {dirty > 0 && <span className="text-amber-300 text-[12px]" title={`변경 파일 ${dirty}개`}>●</span>}
        {repo.behind > 0 && <span className="text-sky-300 text-[12px]">↓{repo.behind}</span>}
        {repo.ahead > 0 && <span className="text-violet-300 text-[12px]">↑{repo.ahead}</span>}
        {repo.operation && <span className="text-red-300 text-[12px]">{repo.operation}</span>}
        <span className="text-zinc-500 text-[11px]">▾</span>
      </button>
      {popup === 'branch' && (
        <BranchPopup repo={repo} align="right" toggle="header" anchor={chipRef.current} onClose={() => setPopup(null)}
          onChanged={(r) => patch(r.repo)}
          actions={{ pull: () => setPopup('pull'), push: () => setPopup('push'), commit: () => setActiveTab('git') }} />
      )}
      {popup === 'pull' && <PullDialog repo={repo} onClose={() => setPopup(null)} onDone={(r) => done(r, '풀')}
        onConflict={(m) => { setPopup(null); setNote({ ok: false, text: m }); setActiveTab('git'); void load(); }} />}
      {popup === 'push' && <PushDialog repo={repo} onClose={() => setPopup(null)} onDone={(r) => done(r, '푸시')} />}
    </div>
  );
}

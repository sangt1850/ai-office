export type ChangeStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'typechange' | 'untracked' | 'conflict';

export interface ChangeFile {
  path: string;
  oldPath: string | null;
  status: ChangeStatus;
  x: string;
  y: string;
  staged: boolean;
  unstaged: boolean;
}

export interface FileContents {
  path: string;
  oldPath: string | null;
  status: ChangeStatus;
  before: string | null;
  after: string | null;
  binary: boolean;
  tooLarge: boolean;
}

export interface LogCommit {
  hash: string;
  short: string;
  parents: string[];
  author: string;
  email: string;
  date: string;
  subject: string;
  refs: string[];
}

export interface CommitDetail extends LogCommit {
  committer: string;
  committedAt: string;
  message: string;
  files: { path: string; oldPath: string | null; status: ChangeStatus }[];
}

export interface RepoState {
  projectId: string;
  projectName: string;
  path: string;
  rel: string;
  branch: string | null;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicts: number;
  stashes?: number;
  operation: 'merge' | 'rebase' | 'cherry-pick' | null;
  remote: { name: string; url: string; webUrl: string | null; host?: string } | null;
  identity: { name: string | null; email: string | null; scope: 'local' | 'global' | 'system' | 'worktree' | null };
  lastCommit: { hash: string; subject: string } | null;
  error: string | null;
}

export interface ActionResult { repo: RepoState; output: string; hash?: string }

export const STATUS_LABEL: Record<ChangeStatus, { letter: string; label: string; cls: string }> = {
  modified: { letter: 'M', label: '수정', cls: 'text-sky-300' },
  added: { letter: 'A', label: '추가', cls: 'text-emerald-300' },
  deleted: { letter: 'D', label: '삭제', cls: 'text-red-300' },
  renamed: { letter: 'R', label: '이름 변경', cls: 'text-violet-300' },
  copied: { letter: 'C', label: '복사', cls: 'text-violet-300' },
  typechange: { letter: 'T', label: '종류 변경', cls: 'text-amber-300' },
  untracked: { letter: '?', label: '새 파일', cls: 'text-zinc-400' },
  conflict: { letter: '!', label: '충돌', cls: 'text-red-400' },
};

export function splitPath(p: string): { name: string; dir: string } {
  const i = p.lastIndexOf('/');
  return i === -1 ? { name: p, dir: '' } : { name: p.slice(i + 1), dir: p.slice(0, i) };
}

export const q = (s: string) => encodeURIComponent(s);

export interface LocalBranch {
  name: string; current: boolean; upstream: string | null; gone: boolean; ahead: number; behind: number; hash: string; subject: string; date: string;
}
export interface RemoteBranch { name: string; remote: string; short: string; hash: string; subject: string; date: string; tracked: string | null }
export interface RemoteLite { name: string; url: string; webUrl: string | null }
export interface BranchList { current: string | null; detached: boolean; local: LocalBranch[]; remote: RemoteBranch[]; remotes: RemoteLite[]; recent?: string[] }

export interface Target { remote: string; branch: string; exists: boolean }
export interface PushPreview { target: Target; current: string | null; remotes: string[]; commits: LogCommit[]; behind: number; tracked: boolean }
export interface PullPreview { target: Target; current: string | null; remotes: string[]; commits: LogCommit[]; ahead: number; dirty: number }

/** Logins this PC already has (host + user only, never a token). */
export interface GitDiscovery {
  logins: { host: string; username: string; protocol: 'https' | 'http'; registered: boolean }[];
  identity: { name: string; email: string } | null;
  sshKeys: string[];
}
export interface GitAccount { id: string; label: string; host: string; username: string; name: string; email: string; sshKey: string }

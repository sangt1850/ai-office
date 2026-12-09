/**
 * Branches, remotes and the push/pull previews of the Git tab (IntelliJ's branch popup, push dialog, pull dialog).
 * Every write is one button press; nothing here fetches or changes anything on its own.
 */
import fs from 'node:fs';
import path from 'node:path';
import { listProjects } from '../project-service.js';
import { parseRemote, repoStatus, type RemoteInfo } from './git-status.js';
import {
  GitError, LOG_FORMAT, action, checkRef, exclusive, finish, git, gitText, parseLog, remoteNames, resolveRepo,
  type ActionResult, type LogCommit,
} from './git-ops.js';

export interface LocalBranch {
  name: string;
  current: boolean;
  /** "origin/main" or null. */
  upstream: string | null;
  /** The upstream branch no longer exists on the remote. */
  gone: boolean;
  ahead: number;
  behind: number;
  hash: string;
  subject: string;
  date: string;
}

export interface RemoteBranch {
  /** "origin/main" */
  name: string;
  remote: string;
  short: string;
  hash: string;
  subject: string;
  date: string;
  /** A local branch tracks it. */
  tracked: string | null;
}

export interface BranchList {
  current: string | null;
  detached: boolean;
  local: LocalBranch[];
  remote: RemoteBranch[];
  remotes: RemoteInfoLite[];
  /** Local branches checked out lately (newest first, from the reflog), for the "최근" section. */
  recent: string[];
}

export interface RemoteInfoLite { name: string; url: string; webUrl: string | null }

const SEP = '\x1f';
const FORMAT = ['%(refname)', '%(objectname)', '%(upstream:short)', '%(upstream:track,nobracket)', '%(committerdate:iso-strict)', '%(contents:subject)', '%(HEAD)']
  .join('%1f'); // for-each-ref takes %xx (hex), not %xNN

/** Branches switched to lately, newest first, from `git reflog --format=%gs` lines ("checkout: moving from a to b"). */
export function recentBranches(reflog: string, locals: string[], limit = 5): string[] {
  const known = new Set(locals);
  const out: string[] = [];
  for (const line of reflog.split('\n')) {
    const m = /^checkout: moving from (\S+) to (\S+)$/.exec(line.trim());
    if (!m) continue;
    for (const name of [m[2]!, m[1]!]) {
      if (known.has(name) && !out.includes(name)) out.push(name);
    }
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

/** Parse `ahead 2, behind 1` / `ahead 2` / `behind 1` / `gone` from for-each-ref's upstream:track. */
export function parseTrack(track: string): { ahead: number; behind: number; gone: boolean } {
  const a = /ahead (\d+)/.exec(track);
  const b = /behind (\d+)/.exec(track);
  return { ahead: a ? Number(a[1]) : 0, behind: b ? Number(b[1]) : 0, gone: /gone/.test(track) };
}

export async function remotesOf(cwd: string): Promise<RemoteInfoLite[]> {
  const out: RemoteInfoLite[] = [];
  let text = '';
  try { text = await gitText(cwd, ['config', '--get-regexp', '^remote\\..*\\.url$']); } catch { return out; }
  for (const line of text.split('\n')) {
    const m = /^remote\.(.+)\.url\s+(.+)$/.exec(line.trim());
    if (!m) continue;
    const info: RemoteInfo | null = parseRemote(m[1]!, m[2]!);
    out.push({ name: m[1]!, url: info?.url ?? m[2]!, webUrl: info?.webUrl ?? null });
  }
  return out;
}

export async function branches(repoPath: string): Promise<BranchList> {
  const r = resolveRepo(repoPath);
  const [st, text, remotes, reflog] = await Promise.all([
    repoStatus(r),
    gitText(r.path, ['for-each-ref', `--format=${FORMAT}`, '--sort=-committerdate', 'refs/heads', 'refs/remotes']),
    remotesOf(r.path),
    gitText(r.path, ['reflog', '-n', '300', '--format=%gs']).catch(() => ''),
  ]);
  const local: LocalBranch[] = [];
  const remote: RemoteBranch[] = [];
  const remoteNameSet = remotes.map((x) => x.name).sort((a, b) => b.length - a.length);
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [ref, hash, upstream, track, date, subject, head] = line.split(SEP);
    if (!ref || !hash) continue;
    if (ref.startsWith('refs/heads/')) {
      const t = parseTrack(track ?? '');
      local.push({ name: ref.slice(11), current: head === '*', upstream: upstream || null, ...t, hash: hash.slice(0, 8), subject: subject ?? '', date: date ?? '' });
    } else if (ref.startsWith('refs/remotes/')) {
      const name = ref.slice(13);
      if (name.endsWith('/HEAD')) continue;
      const rn = remoteNameSet.find((n) => name.startsWith(`${n}/`)) ?? name.split('/')[0]!;
      remote.push({ name, remote: rn, short: name.slice(rn.length + 1), hash: hash.slice(0, 8), subject: subject ?? '', date: date ?? '', tracked: null });
    }
  }
  for (const rb of remote) rb.tracked = local.find((l) => l.upstream === rb.name)?.name ?? null;
  const recent = recentBranches(reflog, local.map((l) => l.name));
  return { current: st.branch, detached: st.detached, local, remote, remotes, recent };
}

// ---------------------------------------------------------------------------
// Branch actions
// ---------------------------------------------------------------------------

async function branchExists(cwd: string, name: string): Promise<boolean> {
  try { await git(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]); return true; } catch { return false; }
}

/** Switch to a local branch, or create a tracking branch from a remote one ("origin/x"). */
export async function checkout(repoPath: string, input: { name: string; remote?: boolean }): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  const name = checkRef(input.name);
  return exclusive(r.path, async () => {
    if (!input.remote) return finish(r, await action(r.path, ['switch', name], 60_000));
    const remotes = await remoteNames(r.path);
    const rn = remotes.sort((a, b) => b.length - a.length).find((n) => name.startsWith(`${n}/`));
    if (!rn) throw new GitError(`원격 브랜치가 아닙니다: ${name}`);
    const localName = name.slice(rn.length + 1);
    // a local branch with that name already exists: just switch to it
    if (await branchExists(r.path, localName)) return finish(r, await action(r.path, ['switch', localName], 60_000));
    return finish(r, await action(r.path, ['switch', '--track', name], 60_000));
  });
}

export async function createBranch(repoPath: string, input: { name: string; from?: string; checkout: boolean }): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  const name = checkRef(input.name);
  const from = input.from ? [checkRef(input.from)] : [];
  return exclusive(r.path, async () => {
    if (await branchExists(r.path, name)) throw new GitError(`"${name}" 브랜치가 이미 있습니다`, 409);
    return finish(r, await action(r.path, input.checkout ? ['switch', '-c', name, ...from] : ['branch', name, ...from], 60_000));
  });
}

export async function renameBranch(repoPath: string, input: { name: string; newName: string }): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  const name = checkRef(input.name);
  const newName = checkRef(input.newName);
  return exclusive(r.path, async () => {
    if (await branchExists(r.path, newName)) throw new GitError(`"${newName}" 브랜치가 이미 있습니다`, 409);
    return finish(r, await action(r.path, ['branch', '-m', name, newName], 30_000));
  });
}

export async function deleteBranch(repoPath: string, input: { name: string; force: boolean }): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  const name = checkRef(input.name);
  return exclusive(r.path, async () => {
    const st = await repoStatus(r);
    if (st.branch === name) throw new GitError('현재 브랜치는 삭제할 수 없습니다. 다른 브랜치로 전환한 뒤 삭제하세요', 409);
    try {
      return await finish(r, await action(r.path, ['branch', input.force ? '-D' : '-d', name], 30_000));
    } catch (e) {
      if (!input.force && /합쳐지지 않은/.test((e as Error).message)) throw new GitError('아직 합쳐지지 않은 커밋이 있는 브랜치입니다', 409, 'not-merged');
      throw e;
    }
  });
}

/** Delete a branch on the remote (git push <remote> --delete). */
export async function deleteRemoteBranch(repoPath: string, input: { name: string }): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  const name = checkRef(input.name);
  return exclusive(r.path, async () => {
    const rn = (await remoteNames(r.path)).sort((a, b) => b.length - a.length).find((n) => name.startsWith(`${n}/`));
    if (!rn) throw new GitError(`원격 브랜치가 아닙니다: ${name}`);
    const short = name.slice(rn.length + 1);
    if (['main', 'master'].includes(short) && !(await branchExists(r.path, short))) throw new GitError('기본 브랜치는 여기서 삭제하지 않습니다', 409);
    return finish(r, await action(r.path, ['push', rn, '--delete', short], 120_000));
  });
}

/** Set or clear which remote branch a local branch pulls from and pushes to. */
export async function setUpstream(repoPath: string, input: { name: string; upstream: string | null }): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  const name = checkRef(input.name);
  return exclusive(r.path, async () => {
    if (input.upstream === null) return finish(r, await action(r.path, ['branch', '--unset-upstream', name], 30_000));
    const up = checkRef(input.upstream);
    return finish(r, await action(r.path, ['branch', `--set-upstream-to=${up}`, name], 30_000));
  });
}

// ---------------------------------------------------------------------------
// Remotes
// ---------------------------------------------------------------------------

const REMOTE_URL = /^(https?:\/\/|ssh:\/\/|git:\/\/|git@|[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:)[^\s]+$/;

export async function addRemote(repoPath: string, input: { name: string; url: string }): Promise<{ remotes: RemoteInfoLite[] }> {
  const r = resolveRepo(repoPath);
  const name = checkRef(input.name);
  const url = input.url.trim();
  // a local path is allowed only when it exists (tests, bare repos on disk)
  const isPath = !REMOTE_URL.test(url) && !url.startsWith('-') && fs.existsSync(path.resolve(url));
  if (!REMOTE_URL.test(url) && !isPath) throw new GitError('원격 주소는 https://…, ssh://…, git@host:path 형식이어야 합니다');
  return exclusive(r.path, async () => {
    if ((await remoteNames(r.path)).includes(name)) throw new GitError(`"${name}" 원격이 이미 있습니다`, 409);
    await action(r.path, ['remote', 'add', name, isPath ? path.resolve(url) : url], 15_000);
    return { remotes: await remotesOf(r.path) };
  });
}

export async function setRemoteUrl(repoPath: string, input: { name: string; url: string }): Promise<{ remotes: RemoteInfoLite[] }> {
  const r = resolveRepo(repoPath);
  const name = checkRef(input.name);
  const url = input.url.trim();
  if (!REMOTE_URL.test(url)) throw new GitError('원격 주소는 https://…, ssh://…, git@host:path 형식이어야 합니다');
  return exclusive(r.path, async () => {
    if (!(await remoteNames(r.path)).includes(name)) throw new GitError(`"${name}" 원격이 없습니다`, 404);
    await action(r.path, ['remote', 'set-url', name, url], 15_000);
    return { remotes: await remotesOf(r.path) };
  });
}

/** `git init` in a folder of a registered project (project root or a folder below it). */
export async function initRepo(projectId: string, rel: string): Promise<{ path: string }> {
  const p = listProjects().find((x) => x.id === projectId);
  if (!p) throw new GitError('프로젝트를 찾을 수 없습니다', 404);
  const parts = rel.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.some((s) => s === '..' || s === '.git' || s.includes('\0') || /^[A-Za-z]:/.test(s))) throw new GitError('잘못된 폴더입니다');
  const dir = path.join(p.rootPath, ...parts);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new GitError('폴더가 없습니다', 404);
  if (fs.existsSync(path.join(dir, '.git'))) throw new GitError('이미 Git 저장소입니다', 409);
  await action(dir, ['init', '-b', 'main'], 15_000);
  return { path: path.resolve(dir) };
}

/** Folders that could become a repository: the project root and its direct sub folders without one. */
export async function initCandidates(projectId: string): Promise<{ rel: string; hasGit: boolean }[]> {
  const p = listProjects().find((x) => x.id === projectId);
  if (!p) throw new GitError('프로젝트를 찾을 수 없습니다', 404);
  const out = [{ rel: '', hasGit: fs.existsSync(path.join(p.rootPath, '.git')) }];
  try {
    for (const e of fs.readdirSync(p.rootPath, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.') && !['node_modules', 'dist', 'build', 'target', 'vendor', 'out', 'coverage'].includes(e.name)) {
        out.push({ rel: e.name, hasGit: fs.existsSync(path.join(p.rootPath, e.name, '.git')) });
      }
    }
  } catch { /* unreadable */ }
  return out;
}

// ---------------------------------------------------------------------------
// Push / pull previews
// ---------------------------------------------------------------------------

export interface Target { remote: string; branch: string; exists: boolean }

/** Where push/pull goes: explicit choice, else the upstream, else origin + same branch name. */
async function target(cwd: string, remote?: string, branch?: string): Promise<{ t: Target; current: string | null; remotes: string[] }> {
  const r = resolveRepo(cwd);
  const [st, remotes] = [await repoStatus(r), await remoteNames(r.path)];
  const sorted = [...remotes].sort((a, b) => b.length - a.length);
  const upRemote = st.upstream ? sorted.find((n) => st.upstream!.startsWith(`${n}/`)) : undefined;
  const rn = remote ?? upRemote ?? (remotes.includes('origin') ? 'origin' : remotes[0]);
  // the upstream's branch name is the default only while the remote is the upstream's remote
  const upBranch = st.upstream && rn && st.upstream.startsWith(`${rn}/`) ? st.upstream.slice(rn.length + 1) : null;
  const bn = branch ?? upBranch ?? st.branch ?? undefined;
  if (!rn) throw new GitError('원격 저장소가 없습니다. 원격을 먼저 추가하세요', 400, 'no-remote');
  if (!remotes.includes(rn)) throw new GitError(`"${rn}" 원격이 없습니다`, 404);
  if (!bn) throw new GitError('브랜치를 정할 수 없습니다 (detached HEAD)');
  checkRef(rn); checkRef(bn);
  let exists = true;
  try { await git(r.path, ['rev-parse', '--verify', '--quiet', `refs/remotes/${rn}/${bn}`]); } catch { exists = false; }
  return { t: { remote: rn, branch: bn, exists }, current: st.branch, remotes };
}

async function count(cwd: string, range: string): Promise<number> {
  try { return Number((await gitText(cwd, ['rev-list', '--count', range])).trim()) || 0; } catch { return 0; }
}

export interface PushPreview {
  target: Target;
  current: string | null;
  remotes: string[];
  /** Commits that would be pushed, newest first. */
  commits: LogCommit[];
  /** Commits on the remote branch that are not here: a normal push will be rejected. */
  behind: number;
  /** The branch already tracks this target. */
  tracked: boolean;
}

export async function pushPreview(repoPath: string, remote?: string, branch?: string): Promise<PushPreview> {
  const r = resolveRepo(repoPath);
  const { t, current, remotes } = await target(repoPath, remote, branch);
  const ref = `refs/remotes/${t.remote}/${t.branch}`;
  let text = '';
  try {
    text = await gitText(r.path, t.exists
      ? ['log', '--date-order', '--max-count=300', LOG_FORMAT, `${ref}..HEAD`]
      : ['log', '--date-order', '--max-count=300', LOG_FORMAT, 'HEAD', '--not', `--remotes=${t.remote}`]);
  } catch { /* no commits */ }
  const behind = t.exists ? await count(r.path, `HEAD..${ref}`) : 0;
  const st = await repoStatus(r);
  return { target: t, current, remotes, commits: parseLog(text), behind, tracked: st.upstream === `${t.remote}/${t.branch}` };
}

export interface PullPreview {
  target: Target;
  current: string | null;
  remotes: string[];
  /** Commits that would come in, newest first. */
  commits: LogCommit[];
  /** Commits here that the remote branch does not have: a merge or rebase will be needed. */
  ahead: number;
  dirty: number;
}

export async function pullPreview(repoPath: string, remote?: string, branch?: string): Promise<PullPreview> {
  const r = resolveRepo(repoPath);
  const { t, current, remotes } = await target(repoPath, remote, branch);
  if (!t.exists) throw new GitError(`${t.remote}/${t.branch} 브랜치를 아직 모릅니다. 먼저 fetch하거나 다른 브랜치를 고르세요`, 404, 'no-remote-branch');
  const ref = `refs/remotes/${t.remote}/${t.branch}`;
  let text = '';
  try { text = await gitText(r.path, ['log', '--date-order', '--max-count=300', LOG_FORMAT, `HEAD..${ref}`]); } catch { /* none */ }
  const ahead = await count(r.path, `${ref}..HEAD`);
  const st = await repoStatus(r);
  return { target: t, current, remotes, commits: parseLog(text), ahead, dirty: st.staged + st.unstaged + st.conflicts };
}

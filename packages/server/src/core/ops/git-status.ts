/**
 * Git overview per project (ARCHITECTURE 18). Read-only; never fetches on its own.
 * User-pressed Git work (commit, pull, push, diffs, history) lives in git-ops.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { getDb } from '../../db/index.js';
import { eventBus } from '../../event-bus.js';
import { listProjects } from '../project-service.js';
import { childEnv } from '../../platform/index.js';

export interface GitRepo {
  projectId: string;
  projectName: string;
  path: string;
  /** Path relative to the project root ('' = the root itself). */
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
  stashes: number;
  /** Merge / rebase / cherry-pick that stopped and waits for the user. */
  operation: 'merge' | 'rebase' | 'cherry-pick' | null;
  lastCommit: { hash: string; subject: string; author: string; date: string } | null;
  /** Remote of the upstream (or origin): where it is hosted and under which account. */
  remote: RemoteInfo | null;
  /** Who new commits are written as, and where that setting comes from. */
  identity: { name: string | null; email: string | null; scope: 'local' | 'global' | 'system' | 'worktree' | null };
  error: string | null;
  checkedAt: number;
}

export interface RemoteInfo {
  name: string;
  /** URL with any password/token removed. */
  url: string;
  host: string;
  provider: 'github' | 'gitlab' | 'bitbucket' | 'azure' | 'other';
  /** Hosted on the provider's public site (github.com, gitlab.com ...) or a company server. */
  selfHosted: boolean;
  /** "owner/repo" or "group/sub/repo". */
  path: string;
  /** Account in the URL (https://user@host or ssh user), if any. */
  user: string | null;
  webUrl: string | null;
}

/** Parse a git remote URL (https, ssh://, scp-like git@host:path). Never returns secrets. */
export function parseRemote(name: string, raw: string): RemoteInfo | null {
  const url = raw.trim();
  let host = '';
  let pathPart = '';
  let user: string | null = null;
  let scheme = 'https';
  const scp = /^(?:([^@/]+)@)?([^:/]+):(?!\/)(.+)$/.exec(url);
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
      const u = new URL(url);
      scheme = u.protocol.replace(':', '');
      host = u.hostname;
      pathPart = decodeURIComponent(u.pathname);
      user = u.username ? decodeURIComponent(u.username) : null;
    } else if (scp && !/^[A-Za-z]:$/.test(`${scp[2]}:`)) {
      scheme = 'ssh';
      user = scp[1] ?? null;
      host = scp[2]!;
      pathPart = scp[3]!;
    } else {
      return null; // local path remote
    }
  } catch {
    return null;
  }
  const path = pathPart.replace(/^\/+/, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const h = host.toLowerCase();
  const provider: RemoteInfo['provider'] = h.includes('github') ? 'github' : h.includes('gitlab') ? 'gitlab'
    : h.includes('bitbucket') ? 'bitbucket' : (h.includes('dev.azure.com') || h.includes('visualstudio.com')) ? 'azure' : 'other';
  const selfHosted = !['github.com', 'gitlab.com', 'bitbucket.org', 'dev.azure.com', 'ssh.dev.azure.com'].includes(h);
  // "git" is the shared ssh user on every provider, not an account
  const account = user && user !== 'git' ? user : null;
  const clean = scheme === 'ssh' ? `${user ? `${user}@` : ''}${host}:${path}` : `${scheme}://${account ? `${account}@` : ''}${host}/${path}`;
  const webUrl = scheme === 'http' || scheme === 'https' || scheme === 'ssh' ? `https://${host}/${path}` : null;
  return { name, url: clean, host, provider, selfHosted, path, user: account, webUrl };
}

export const GIT_ENV: Record<string, string> = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' };

function git(cwd: string, args: string[], timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, env: childEnv(GIT_ENV), encoding: 'utf-8', timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim().split('\n').slice(-2).join(' '))) : resolve(stdout)));
  });
}

/** Parse `git status --porcelain=v2 --branch`. */
export function parseStatusV2(text: string): Pick<GitRepo, 'branch' | 'detached' | 'upstream' | 'ahead' | 'behind' | 'staged' | 'unstaged' | 'untracked' | 'conflicts'> {
  const out = { branch: null as string | null, detached: false, upstream: null as string | null, ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0, conflicts: 0 };
  for (const line of text.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      const head = line.slice(14).trim();
      if (head === '(detached)') out.detached = true;
      else out.branch = head;
    } else if (line.startsWith('# branch.upstream ')) {
      out.upstream = line.slice(18).trim();
    } else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) { out.ahead = Number(m[1]); out.behind = Number(m[2]); }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const xy = line.slice(2, 4);
      if (xy[0] !== '.') out.staged += 1;
      if (xy[1] !== '.') out.unstaged += 1;
    } else if (line.startsWith('u ')) {
      out.conflicts += 1;
    } else if (line.startsWith('? ')) {
      if (!line.endsWith('/')) out.untracked += 1; // "dir/" = a repository nested in this one (listed on its own)
    }
  }
  return out;
}

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', 'out', 'coverage', '.git']);

/**
 * Repositories of every project: the project root, folders up to two levels below it (be/, apps/web ...)
 * and git units. A root repo and sub repos can exist side by side; each one is listed separately.
 */
export function findRepos(): { projectId: string; projectName: string; root: string; path: string }[] {
  const out: { projectId: string; projectName: string; root: string; path: string }[] = [];
  const seen = new Set<string>();
  const add = (projectId: string, projectName: string, root: string, dir: string) => {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key) || !fs.existsSync(path.join(dir, '.git'))) return;
    seen.add(key);
    out.push({ projectId, projectName, root, path: path.resolve(dir) });
  };
  const subdirs = (dir: string): string[] => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)).map((e) => path.join(dir, e.name));
    } catch { return []; }
  };
  for (const p of listProjects()) {
    add(p.id, p.name, p.rootPath, p.rootPath);
    for (const d1 of subdirs(p.rootPath)) {
      add(p.id, p.name, p.rootPath, d1);
      // second level only below folders that are not repos themselves, to keep the scan cheap
      if (!fs.existsSync(path.join(d1, '.git'))) for (const d2 of subdirs(d1)) add(p.id, p.name, p.rootPath, d2);
    }
    try {
      for (const u of getDb().prepare(`SELECT path FROM unit WHERE project_id = ? AND kind = 'git'`).all(p.id)) add(p.id, p.name, p.rootPath, String(u['path']));
    } catch { /* no unit table */ }
  }
  return out;
}

export function operationState(dir: string): GitRepo['operation'] {
  const g = path.join(dir, '.git');
  try {
    if (!fs.statSync(g).isDirectory()) return null; // worktree / submodule pointer file
    if (fs.existsSync(path.join(g, 'rebase-merge')) || fs.existsSync(path.join(g, 'rebase-apply'))) return 'rebase';
    if (fs.existsSync(path.join(g, 'MERGE_HEAD'))) return 'merge';
    if (fs.existsSync(path.join(g, 'CHERRY_PICK_HEAD'))) return 'cherry-pick';
  } catch { /* no .git directory */ }
  return null;
}

export async function repoStatus(r: { projectId: string; projectName: string; root: string; path: string }): Promise<GitRepo> {
  const base: GitRepo = {
    projectId: r.projectId, projectName: r.projectName, path: r.path,
    rel: path.relative(r.root, r.path).replace(/\\/g, '/'),
    branch: null, detached: false, upstream: null, ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0, conflicts: 0,
    stashes: 0, operation: null, lastCommit: null, remote: null, identity: { name: null, email: null, scope: null }, error: null, checkedAt: Date.now(),
  };
  try {
    const [st, log, stash, remotes, idName, idEmail] = await Promise.all([
      git(r.path, ['status', '--porcelain=v2', '--branch', '--untracked-files=all']),
      git(r.path, ['log', '-1', '--format=%h%x1f%s%x1f%an%x1f%cI']).catch(() => ''),
      git(r.path, ['stash', 'list']).catch(() => ''),
      git(r.path, ['config', '--get-regexp', '^remote\\..*\\.url$']).catch(() => ''),
      git(r.path, ['config', '--show-scope', '--get', 'user.name']).catch(() => ''),
      git(r.path, ['config', '--show-scope', '--get', 'user.email']).catch(() => ''),
    ]);
    Object.assign(base, parseStatusV2(st));
    base.operation = operationState(r.path);
    const [hash, subject, author, date] = log.trim().split('\x1f');
    if (hash) base.lastCommit = { hash, subject: subject ?? '', author: author ?? '', date: date ?? '' };
    base.stashes = stash.split('\n').filter((l) => l.trim()).length;
    // The upstream's remote first, then origin, then any
    const urls = new Map<string, string>();
    for (const line of remotes.split('\n')) {
      const m = /^remote\.(.+)\.url\s+(.+)$/.exec(line.trim());
      if (m) urls.set(m[1]!, m[2]!);
    }
    const upstreamRemote = base.upstream ? [...urls.keys()].find((n) => base.upstream!.startsWith(`${n}/`)) : undefined;
    const pick = upstreamRemote ?? (urls.has('origin') ? 'origin' : [...urls.keys()][0]);
    if (pick) base.remote = parseRemote(pick, urls.get(pick)!);
    const scoped = (out: string) => {
      const m = /^(\w+)\t(.*)$/.exec(out.trim());
      return m ? { scope: m[1]!, value: m[2]! } : null;
    };
    const n = scoped(idName);
    const e = scoped(idEmail);
    const scope = (e?.scope ?? n?.scope ?? null) as GitRepo['identity']['scope'];
    base.identity = { name: n?.value ?? null, email: e?.value ?? null, scope: scope && ['local', 'global', 'system', 'worktree'].includes(scope) ? scope : null };
  } catch (e) {
    base.error = e instanceof Error ? e.message : String(e);
  }
  return base;
}

let cache: { at: number; repos: GitRepo[] } | null = null;
let busy: Promise<GitRepo[]> | null = null;
/** When each repo was last stored from a fresh read (an action, a project refresh). */
const storedAt = new Map<string, number>();

/** A full scan that started before a repo was re-read must not put the older state back. */
function keepNewer(scanned: GitRepo[], startedAt: number): GitRepo[] {
  return scanned.map((r) => ((storedAt.get(r.path) ?? 0) >= startedAt ? cache?.repos.find((x) => x.path === r.path) ?? r : r));
}

let busyStartedAt = 0;

export async function allStatus(force = false, askedAt = Date.now()): Promise<GitRepo[]> {
  if (!force && cache && Date.now() - cache.at < 30_000) return cache.repos;
  if (busy) {
    // A forced read wants what is there now (e.g. a project added after a running scan started): join only a scan
    // that started after it was asked, otherwise wait and scan again.
    if (!force || busyStartedAt >= askedAt) return busy;
    await busy.catch(() => undefined);
    return allStatus(true, askedAt);
  }
  busyStartedAt = Date.now();
  busy = (async () => {
    const startedAt = busyStartedAt;
    const repos = keepNewer(await Promise.all(findRepos().map(repoStatus)), startedAt);
    cache = { at: Date.now(), repos };
    return repos;
  })().finally(() => { busy = null; });
  return busy;
}

export function cachedStatus(): GitRepo[] | null {
  return cache?.repos ?? null;
}

/** Re-read one project's repos (after a terminal finished a turn there). */
export async function refreshProject(projectId: string): Promise<void> {
  const repos = findRepos().filter((r) => r.projectId === projectId);
  if (repos.length === 0) return;
  const startedAt = Date.now();
  const fresh = keepNewer(await Promise.all(repos.map(repoStatus)), startedAt);
  for (const r of fresh) storedAt.set(r.path, Math.max(storedAt.get(r.path) ?? 0, startedAt));
  const others = (cache?.repos ?? []).filter((r) => r.projectId !== projectId);
  cache = { at: cache?.at ?? Date.now(), repos: [...others, ...fresh] };
  eventBus.emit('ws:broadcast', { type: 'ops.git', projectId });
}

/** `git fetch` on user request only. */
export async function fetchRepo(repoPath: string): Promise<GitRepo> {
  const r = findRepos().find((x) => x.path.toLowerCase() === path.resolve(repoPath).toLowerCase());
  if (!r) throw Object.assign(new Error('등록된 프로젝트의 저장소가 아닙니다'), { status: 404 });
  try {
    await git(r.path, ['fetch', '--all', '--prune'], 60_000);
  } catch (e) {
    throw Object.assign(new Error(`fetch 실패: ${e instanceof Error ? e.message : String(e)}`), { status: 502 });
  }
  const st = await repoStatus(r);
  storeRepoStatus(st);
  return st;
}

/** Put a freshly read repo into the cache and tell the screens. */
export function storeRepoStatus(st: GitRepo): void {
  storedAt.set(st.path, Date.now());
  if (cache) {
    cache.repos = cache.repos.some((x) => x.path === st.path) ? cache.repos.map((x) => (x.path === st.path ? st : x)) : [...cache.repos, st];
  }
  eventBus.emit('ws:broadcast', { type: 'ops.git', projectId: st.projectId });
}

export function summaryByProject(): Record<string, { repos: number; dirty: number; ahead: number; behind: number; branch: string | null }> {
  const out: Record<string, { repos: number; dirty: number; ahead: number; behind: number; branch: string | null }> = {};
  for (const r of cache?.repos ?? []) {
    const o = (out[r.projectId] ??= { repos: 0, dirty: 0, ahead: 0, behind: 0, branch: null });
    o.repos += 1;
    if (r.staged + r.unstaged + r.untracked + r.conflicts > 0) o.dirty += 1;
    o.ahead += r.ahead;
    o.behind += r.behind;
    if (r.rel === '' || o.branch === null) o.branch = r.branch;
  }
  return out;
}

// A terminal finished a turn → its project's files may have changed
const pending = new Map<string, NodeJS.Timeout>();
eventBus.on('ws:broadcast', (payload) => {
  const p = payload as { type?: string; status?: { projectId?: string; state?: string } };
  if (p.type !== 'terminal.status' || p.status?.state !== 'done' || !p.status.projectId) return;
  const id = p.status.projectId;
  if (pending.has(id) || !cache) return;
  const t = setTimeout(() => { pending.delete(id); void refreshProject(id).catch(() => {}); }, 1500);
  t.unref();
  pending.set(id, t);
});

/**
 * Git work on a project's repository, IntelliJ-style (ARCHITECTURE 18.1): local changes with before/after
 * contents, history with commit details, and the actions the user presses (commit, pull, push).
 * Nothing here runs on its own: every write is one button press. Never force-pushes, never discards changes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { runFile } from '../../platform/process.js';
import { pathKey, samePath } from '../../platform/paths.js';
import { findRepos, repoStatus, storeRepoStatus, operationState, GIT_ENV, type GitRepo } from './git-status.js';

export type ChangeStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'typechange' | 'untracked' | 'conflict';

export interface ChangeFile {
  /** Repo-relative path with forward slashes. */
  path: string;
  /** Path before a rename/copy. */
  oldPath: string | null;
  status: ChangeStatus;
  /** Index (X) and worktree (Y) letters from porcelain v2 ('.' = unchanged). */
  x: string;
  y: string;
  staged: boolean;
  unstaged: boolean;
}

export interface FileContents {
  path: string;
  oldPath: string | null;
  status: ChangeStatus;
  /** null = the file does not exist on that side. */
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

export interface ActionResult { repo: GitRepo; output: string; hash?: string }

const MAX_FILE_BYTES = 1_500_000;
const WRITE_ENV = { ...GIT_ENV, GIT_LITERAL_PATHSPECS: '1', GIT_MERGE_AUTOEDIT: 'no', GIT_EDITOR: 'true' };

export class GitError extends Error {
  constructor(message: string, readonly status = 400, readonly code?: string) { super(message); }
}

export async function git(cwd: string, args: string[], opts: { input?: string; timeoutMs?: number; env?: Record<string, string> } = {}): Promise<Buffer> {
  const r = await runFile('git', args, { cwd, env: opts.env ?? GIT_ENV, input: opts.input, timeoutMs: opts.timeoutMs ?? 20_000 });
  if (r.code !== 0) throw new GitError(cleanError(r.stderr || r.stdout.toString('utf-8')), 502);
  return r.stdout;
}

export async function gitText(cwd: string, args: string[], opts: { input?: string; timeoutMs?: number; env?: Record<string, string> } = {}): Promise<string> {
  return (await git(cwd, args, opts)).toString('utf-8');
}

export function cleanError(text: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('hint:'));
  return lines.slice(-4).join(' ') || 'git 명령이 실패했습니다';
}

/** A registered project's repository (root or a repo inside it). */
export function resolveRepo(repoPath: string): { projectId: string; projectName: string; root: string; path: string } {
  const r = findRepos().find((x) => samePath(x.path, repoPath));
  if (!r) throw new GitError('등록된 프로젝트의 저장소가 아닙니다', 404);
  return r;
}

/** Repo-relative path from the client: no absolute paths, no "..". */
export function safeRel(file: string): string {
  const f = file.replace(/\\/g, '/');
  if (!f || f.startsWith('/') || /^[A-Za-z]:/.test(f) || f.split('/').some((s) => s === '..' || s === '') || f.includes('\0')) {
    throw new GitError(`잘못된 파일 경로: ${file}`);
  }
  return f;
}

const busy = new Set<string>();
export async function exclusive<T>(repoPath: string, fn: () => Promise<T>): Promise<T> {
  const key = pathKey(repoPath);
  if (busy.has(key)) throw new GitError('이 저장소에서 다른 Git 작업이 진행 중입니다', 409);
  busy.add(key);
  try { return await fn(); } finally { busy.delete(key); }
}

// ---------------------------------------------------------------------------
// Local changes
// ---------------------------------------------------------------------------

function fields(line: string, n: number): { parts: string[]; rest: string } {
  const parts: string[] = [];
  let i = 0;
  for (let k = 0; k < n; k++) {
    const sp = line.indexOf(' ', i);
    if (sp === -1) return { parts, rest: '' };
    parts.push(line.slice(i, sp));
    i = sp + 1;
  }
  return { parts, rest: line.slice(i) };
}

function trackedStatus(x: string, y: string): ChangeStatus {
  if (x === 'R') return 'renamed';
  if (x === 'C') return 'copied';
  if (x === 'A') return 'added';
  if (x === 'D' || y === 'D') return 'deleted';
  if (x === 'T' || y === 'T') return 'typechange';
  return 'modified';
}

/** Parse `git status --porcelain=v2 -z --untracked-files=all` (no branch header). */
export function parseChangesZ(text: string): ChangeFile[] {
  const recs = text.split('\0');
  const out: ChangeFile[] = [];
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i]!;
    if (!rec || rec.startsWith('#')) continue;
    const kind = rec[0];
    if (kind === '1') {
      const { parts, rest } = fields(rec, 8);
      const xy = parts[1] ?? '..';
      out.push({ path: rest, oldPath: null, x: xy[0]!, y: xy[1]!, status: trackedStatus(xy[0]!, xy[1]!), staged: xy[0] !== '.', unstaged: xy[1] !== '.' });
    } else if (kind === '2') {
      const { parts, rest } = fields(rec, 9);
      const xy = parts[1] ?? '..';
      const oldPath = recs[++i] ?? null;
      out.push({ path: rest, oldPath, x: xy[0]!, y: xy[1]!, status: trackedStatus(xy[0]!, xy[1]!), staged: xy[0] !== '.', unstaged: xy[1] !== '.' });
    } else if (kind === 'u') {
      const { parts, rest } = fields(rec, 10);
      const xy = parts[1] ?? 'UU';
      out.push({ path: rest, oldPath: null, x: xy[0]!, y: xy[1]!, status: 'conflict', staged: false, unstaged: true });
    } else if (kind === '?') {
      out.push({ path: rec.slice(2), oldPath: null, x: '?', y: '?', status: 'untracked', staged: false, unstaged: true });
    }
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export async function listChanges(repoPath: string): Promise<ChangeFile[]> {
  // A repository nested inside this one shows up as an untracked "dir/" entry: it has its own Git tab entry.
  return parseChangesZ(await gitText(repoPath, ['status', '--porcelain=v2', '-z', '--untracked-files=all']))
    .filter((c) => !(c.status === 'untracked' && c.path.endsWith('/')));
}

export async function changes(repoPath: string): Promise<{ repo: GitRepo; files: ChangeFile[]; mergeMessage: string | null }> {
  const r = resolveRepo(repoPath);
  const [repo, files] = await Promise.all([repoStatus(r), listChanges(r.path)]);
  let mergeMessage: string | null = null;
  if (repo.operation === 'merge') {
    try { mergeMessage = fs.readFileSync(path.join(r.path, '.git', 'MERGE_MSG'), 'utf-8').split(/\r?\n/).filter((l) => !l.startsWith('#')).join('\n').trim() || null; } catch { /* none */ }
  }
  return { repo, files, mergeMessage };
}

function decode(buf: Buffer): { text: string | null; binary: boolean; tooLarge: boolean } {
  if (buf.length > MAX_FILE_BYTES) return { text: null, binary: false, tooLarge: true };
  if (buf.subarray(0, 8000).includes(0)) return { text: null, binary: true, tooLarge: false };
  return { text: buf.toString('utf-8'), binary: false, tooLarge: false };
}

/** Blob at `rev:path`, or null when it does not exist there. */
async function blob(repoPath: string, rev: string, file: string): Promise<Buffer | null> {
  const r = await runFile('git', ['cat-file', 'blob', `${rev}:${file}`], { cwd: repoPath, env: GIT_ENV, timeoutMs: 20_000, maxBytes: 64 * 1024 * 1024 });
  return r.code === 0 ? r.stdout : null;
}

function contents(base: Omit<FileContents, 'before' | 'after' | 'binary' | 'tooLarge'>, before: Buffer | null, after: Buffer | null): FileContents {
  const b = before ? decode(before) : { text: null, binary: false, tooLarge: false };
  const a = after ? decode(after) : { text: null, binary: false, tooLarge: false };
  const binary = b.binary || a.binary;
  const tooLarge = b.tooLarge || a.tooLarge;
  return {
    ...base,
    before: binary || tooLarge ? (before ? '' : null) : b.text,
    after: binary || tooLarge ? (after ? '' : null) : a.text,
    binary,
    tooLarge,
  };
}

/** HEAD version vs the file on disk, for one changed file. */
export async function workingFile(repoPath: string, file: string): Promise<FileContents> {
  const r = resolveRepo(repoPath);
  const rel = safeRel(file);
  const ch = (await listChanges(r.path)).find((c) => c.path === rel);
  if (!ch) throw new GitError('변경되지 않은 파일입니다', 404);
  const before = ch.status === 'untracked' || ch.status === 'added' ? null : await blob(r.path, 'HEAD', ch.oldPath ?? ch.path);
  const abs = path.join(r.path, ...rel.split('/'));
  let after: Buffer | null = null;
  try {
    const st = fs.statSync(abs);
    if (st.isFile()) after = st.size > MAX_FILE_BYTES ? Buffer.alloc(MAX_FILE_BYTES + 1) : fs.readFileSync(abs);
  } catch { /* deleted */ }
  return contents({ path: ch.path, oldPath: ch.oldPath, status: ch.status }, before, after);
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

const HASH = /^[0-9a-f]{4,64}$/i;
function checkHash(hash: string): string {
  if (!HASH.test(hash)) throw new GitError('잘못된 커밋 해시');
  return hash;
}

function parseRefs(d: string): string[] {
  return d.split(',').map((s) => s.trim()).filter(Boolean);
}

export const LOG_FORMAT = '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%D%x1f%s%x1e';

export function parseLog(text: string): LogCommit[] {
  const commits: LogCommit[] = [];
  for (const rec of text.split('\x1e')) {
    const t = rec.replace(/^\s+/, '');
    if (!t) continue;
    const [hash, parents, author, email, date, refs, subject] = t.split('\x1f');
    if (!hash) continue;
    commits.push({ hash, short: hash.slice(0, 8), parents: parents ? parents.split(' ').filter(Boolean) : [], author: author ?? '', email: email ?? '', date: date ?? '', subject: subject ?? '', refs: parseRefs(refs ?? '') });
  }
  return commits;
}

/** Branch / tag / remote-branch name as the client may send it: no option-like or odd names. */
export function checkRef(name: string): string {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._/@#+-]*$/.test(name) || name.includes('..') || name.endsWith('/') || name.endsWith('.lock') || name.length > 200) {
    throw new GitError(`잘못된 브랜치 이름: ${name}`);
  }
  return name;
}

export interface LogFilter { ref?: string; search?: string; author?: string }

export async function log(repoPath: string, opts: { limit: number; skip: number; all: boolean } & LogFilter): Promise<{ commits: LogCommit[]; hasMore: boolean }> {
  const r = resolveRepo(repoPath);
  const args = ['log', '--date-order', `--max-count=${opts.limit + 1}`, `--skip=${opts.skip}`, LOG_FORMAT];
  if (opts.search) args.push('-i', '--fixed-strings', `--grep=${opts.search}`);
  if (opts.author) args.push('-i', `--author=${opts.author.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`);
  if (opts.ref) args.push(checkRef(opts.ref), '--');
  else if (opts.all) args.push('--branches', '--remotes', '--tags', 'HEAD');
  let text = '';
  try { text = await gitText(r.path, args); } catch { return { commits: [], hasMore: false }; } // no commits yet
  const commits = parseLog(text);
  return { commits: commits.slice(0, opts.limit), hasMore: commits.length > opts.limit };
}

const NAME_STATUS: Record<string, ChangeStatus> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'typechange', U: 'conflict' };

/** Parse `git diff-tree -r -M -z --name-status`. */
export function parseNameStatusZ(text: string): CommitDetail['files'] {
  const recs = text.split('\0');
  const out: CommitDetail['files'] = [];
  for (let i = 0; i < recs.length; i++) {
    const code = recs[i];
    if (!code) continue;
    const letter = code[0]!;
    if (letter === 'R' || letter === 'C') {
      const oldPath = recs[++i] ?? '';
      const p = recs[++i] ?? '';
      out.push({ path: p, oldPath, status: NAME_STATUS[letter]! });
    } else if (NAME_STATUS[letter]) {
      out.push({ path: recs[++i] ?? '', oldPath: null, status: NAME_STATUS[letter]! });
    } else if (/^[0-9a-f]{7,}$/i.test(code)) {
      continue; // commit id line some git versions print first
    }
  }
  return out.filter((f) => f.path);
}

async function commitFiles(repoPath: string, hash: string, parents: string[]): Promise<CommitDetail['files']> {
  const args = parents[0] ? ['diff-tree', '-r', '-M', '-z', '--name-status', parents[0], hash] : ['diff-tree', '-r', '-M', '-z', '--name-status', '--root', hash];
  return parseNameStatusZ(await gitText(repoPath, args));
}

export async function commitDetail(repoPath: string, hash: string): Promise<CommitDetail> {
  const r = resolveRepo(repoPath);
  checkHash(hash);
  const text = await gitText(r.path, ['show', '-s', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%cI%x1f%D%x1f%B', hash]);
  const [full, parents, author, email, date, committer, committedAt, refs, ...msg] = text.split('\x1f');
  if (!full) throw new GitError('커밋을 찾을 수 없습니다', 404);
  const parentList = parents ? parents.split(' ').filter(Boolean) : [];
  const message = msg.join('\x1f').replace(/\s+$/, '');
  return {
    hash: full, short: full.slice(0, 8), parents: parentList, author: author ?? '', email: email ?? '', date: date ?? '',
    subject: message.split('\n')[0] ?? '', refs: parseRefs(refs ?? ''), committer: committer ?? '', committedAt: committedAt ?? '', message,
    files: await commitFiles(r.path, full, parentList),
  };
}

/** One file in a commit, compared with the commit's first parent. */
export async function commitFile(repoPath: string, hash: string, file: string): Promise<FileContents> {
  const r = resolveRepo(repoPath);
  checkHash(hash);
  const rel = safeRel(file);
  const parents = (await gitText(r.path, ['rev-list', '--parents', '-n', '1', hash])).trim().split(' ').slice(1);
  const f = (await commitFiles(r.path, hash, parents)).find((x) => x.path === rel);
  if (!f) throw new GitError('이 커밋에서 바뀐 파일이 아닙니다', 404);
  const before = f.status === 'added' || !parents[0] ? null : await blob(r.path, parents[0], f.oldPath ?? f.path);
  const after = f.status === 'deleted' ? null : await blob(r.path, hash, f.path);
  return contents({ path: f.path, oldPath: f.oldPath, status: f.status }, before, after);
}

// ---------------------------------------------------------------------------
// Actions (one button press each)
// ---------------------------------------------------------------------------

export async function finish(r: ReturnType<typeof resolveRepo>, output: string, hash?: string): Promise<ActionResult> {
  const repo = await repoStatus(r);
  storeRepoStatus(repo);
  return { repo, output: output.trim(), ...(hash ? { hash } : {}) };
}

/** Run a git action and return its combined output; a failure becomes a readable error. */
export async function action(cwd: string, args: string[], timeoutMs: number, input?: string): Promise<string> {
  const res = await runFile('git', args, { cwd, env: WRITE_ENV, input, timeoutMs });
  const out = `${res.stdout.toString('utf-8')}\n${res.stderr}`.trim();
  if (res.code !== 0) throw new GitError(explain(out), 502);
  return out;
}

export function explain(out: string): string {
  if (/\[rejected\]|non-fast-forward|fetch first/i.test(out)) return '원격에 내 쪽에 없는 커밋이 있어 push가 거부됐습니다. pull로 받은 뒤 다시 push하세요.';
  if (/Not possible to fast-forward|diverging branches|cannot fast-forward/i.test(out)) return '내 커밋과 원격 커밋이 갈라져 있어 fast-forward pull을 할 수 없습니다. 터미널에서 merge 또는 rebase로 합치세요.';
  if (/would be overwritten by merge/i.test(out)) return `받아올 커밋이 내 변경 파일을 덮어쓰게 되어 pull을 멈췄습니다. 먼저 커밋하거나 stash하세요. (${cleanError(out)})`;
  if (/terminal prompts disabled|could not read Username|Authentication failed|Permission denied \(publickey/i.test(out)) {
    return `원격 인증에 실패했습니다. 터미널에서 한 번 직접 push/pull해서 로그인 정보를 저장한 뒤 다시 시도하세요. (${cleanError(out)})`;
  }
  if (/would be overwritten by checkout|Your local changes to the following files would be overwritten|overwritten by checkout/i.test(out)) return `변경한 파일이 있어 전환할 수 없습니다. 먼저 커밋하세요. (${cleanError(out)})`;
  if (/cannot pull with rebase|You have unstaged changes|contains uncommitted changes/i.test(out)) return `커밋하지 않은 변경이 있어 rebase할 수 없습니다. 먼저 커밋하세요. (${cleanError(out)})`;
  if (/not fully merged/i.test(out)) return '아직 합쳐지지 않은 커밋이 있는 브랜치입니다';
  if (/already exists/i.test(out)) return `이미 있는 이름입니다. (${cleanError(out)})`;
  if (/Please tell me who you are|empty ident/i.test(out)) return '커밋 작성자(user.name / user.email)가 설정되지 않았습니다. git config로 설정한 뒤 다시 시도하세요.';
  return cleanError(out);
}

export async function commit(repoPath: string, input: { files: string[]; message: string; push: boolean }): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  const message = input.message.replace(/\r\n/g, '\n').trim();
  if (!message) throw new GitError('커밋 메시지를 입력하세요');
  const wanted = new Set(input.files.map(safeRel));
  // finishing a merge may need no file at all (every conflict resolved to what HEAD already has)
  if (wanted.size === 0 && operationState(r.path) !== 'merge') throw new GitError('커밋할 파일을 고르세요');
  return exclusive(r.path, async () => {
    const current = await listChanges(r.path);
    const picked = current.filter((c) => wanted.has(c.path));
    const merging = operationState(r.path) === 'merge';
    const unknown = [...wanted].filter((w) => !current.some((c) => c.path === w));
    // A merge commit takes everything the merge staged; a conflict resolved to HEAD's side simply left the list.
    if (unknown.length && !merging) throw new GitError(`변경 목록에 없는 파일: ${unknown.slice(0, 3).join(', ')}`, 409);
    const conflicts = picked.filter((c) => c.status === 'conflict');
    if (conflicts.length) throw new GitError(`충돌을 먼저 해결하세요: ${conflicts.map((c) => c.path).slice(0, 3).join(', ')}`, 409);
    if (merging && current.some((c) => c.status === 'conflict')) throw new GitError('merge 중이고 아직 충돌 파일이 남아 있습니다. 모두 해결한 뒤 커밋하세요', 409);
    // Stage what is still in the index or on disk (a staged deletion/rename source is neither), then commit
    // only these paths; `git commit -- paths` also sees HEAD, so a rename is committed as both its sides.
    const toAdd = picked.filter((c) => c.x !== 'D').map((c) => c.path);
    const paths = [...new Set(picked.flatMap((c) => (c.oldPath ? [c.path, c.oldPath] : [c.path])))];
    if (toAdd.length) await action(r.path, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], 60_000, toAdd.join('\0'));
    // Finishing a merge commits everything that merge staged (git refuses a partial commit then).
    let out = merging
      ? await action(r.path, ['commit', '--cleanup=strip', '-m', message], 120_000)
      : await action(r.path, ['commit', '--cleanup=strip', '-m', message, '--pathspec-from-file=-', '--pathspec-file-nul'], 120_000, paths.join('\0'));
    const hash = (await gitText(r.path, ['rev-parse', '--short', 'HEAD'])).trim();
    if (input.push) {
      try {
        out += `\n${await pushInner(r, { setUpstream: false })}`;
      } catch (e) {
        const res = await finish(r, out, hash);
        throw Object.assign(new GitError(`커밋 ${hash}은 만들었지만 push에 실패했습니다: ${(e as Error).message}`, 502), { result: res });
      }
    }
    return finish(r, out, hash);
  });
}

export async function remoteNames(cwd: string): Promise<string[]> {
  return (await gitText(cwd, ['remote'])).split('\n').map((s) => s.trim()).filter(Boolean);
}

async function knownRemote(cwd: string, name: string): Promise<string> {
  checkRef(name);
  if (!(await remoteNames(cwd)).includes(name)) throw new GitError(`"${name}" 원격이 없습니다`, 404);
  return name;
}

export interface PushOpts { setUpstream: boolean; remote?: string; branch?: string; force?: boolean }

async function pushInner(r: ReturnType<typeof resolveRepo>, o: PushOpts): Promise<string> {
  const st = await repoStatus(r);
  if (st.detached || !st.branch) throw new GitError('브랜치가 아닌 커밋(detached HEAD)에 있어 push할 수 없습니다');
  const lease = o.force ? ['--force-with-lease'] : [];
  if (o.remote || o.branch) {
    const remote = await knownRemote(r.path, o.remote ?? st.remote?.name ?? 'origin');
    const branch = checkRef(o.branch ?? st.branch);
    return action(r.path, ['push', ...(o.setUpstream ? ['-u'] : []), ...lease, remote, `HEAD:refs/heads/${branch}`], 120_000);
  }
  if (st.upstream) return action(r.path, ['push', ...lease], 120_000);
  const remotes = await remoteNames(r.path);
  const remote = st.remote?.name ?? (remotes.includes('origin') ? 'origin' : remotes[0]);
  if (!remote) throw new GitError('원격 저장소가 없습니다. 푸시 창에서 원격을 추가하세요', 400, 'no-remote');
  if (!o.setUpstream) throw new GitError(`"${st.branch}" 브랜치에 연결된 원격 브랜치가 없습니다. ${remote}에 새로 올릴까요?`, 428, 'no-upstream');
  return action(r.path, ['push', '-u', ...lease, remote, 'HEAD'], 120_000);
}

export async function push(repoPath: string, opts: PushOpts): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  return exclusive(r.path, async () => finish(r, await pushInner(r, opts)));
}

export type PullMode = 'ff-only' | 'merge' | 'rebase';

export async function pull(repoPath: string, opts: { remote?: string; branch?: string; mode?: PullMode } = {}): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  return exclusive(r.path, async () => {
    const st = await repoStatus(r);
    if (st.detached) throw new GitError('브랜치가 아닌 커밋(detached HEAD)에서는 pull할 수 없습니다');
    if (operationState(r.path)) throw new GitError('진행 중인 merge/rebase를 먼저 끝내거나 취소하세요', 409);
    const mode = opts.mode ?? 'ff-only';
    const flag = mode === 'rebase' ? '--rebase' : mode === 'merge' ? '--no-rebase' : '--ff-only';
    const target: string[] = [];
    if (opts.remote || opts.branch) {
      target.push(await knownRemote(r.path, opts.remote ?? st.remote?.name ?? 'origin'), checkRef(opts.branch ?? st.branch ?? ''));
    } else if (!st.upstream) {
      throw new GitError('연결된 원격 브랜치가 없어 pull할 수 없습니다. 풀 창에서 받을 원격 브랜치를 고르세요');
    }
    try {
      return await finish(r, await action(r.path, ['pull', '--no-edit', flag, ...target], 120_000));
    } catch (e) {
      if (operationState(r.path)) {
        const res = await finish(r, '');
        throw Object.assign(new GitError(`충돌이 발생했습니다. 변경 탭에서 충돌 파일을 해결한 뒤 ${mode === 'rebase' ? '계속' : '커밋'}하거나 취소하세요`, 409, 'conflict'), { result: res });
      }
      throw e;
    }
  });
}

/** Abort or continue a merge/rebase that stopped on conflicts. */
export async function operation(repoPath: string, act: 'abort' | 'continue'): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  return exclusive(r.path, async () => {
    const op = operationState(r.path);
    if (!op) throw new GitError('진행 중인 merge/rebase가 없습니다', 409);
    if (act === 'continue' && op === 'merge') throw new GitError('merge는 변경 탭에서 커밋하면 끝납니다', 409);
    const cmd = op === 'cherry-pick' ? 'cherry-pick' : op;
    return finish(r, await action(r.path, [cmd, act === 'abort' ? '--abort' : '--continue'], 120_000));
  });
}

/** Resolve one conflicted file: take our side, their side, or accept the file as edited. */
export async function resolve(repoPath: string, file: string, side: 'ours' | 'theirs' | 'mark'): Promise<ActionResult> {
  const r = resolveRepo(repoPath);
  const rel = safeRel(file);
  return exclusive(r.path, async () => {
    const ch = (await listChanges(r.path)).find((c) => c.path === rel);
    if (!ch || ch.status !== 'conflict') throw new GitError('충돌 중인 파일이 아닙니다', 409);
    if (side === 'mark') {
      const text = fs.existsSync(path.join(r.path, ...rel.split('/'))) ? fs.readFileSync(path.join(r.path, ...rel.split('/')), 'utf-8') : '';
      if (/^(<{7} |={7}$|>{7} )/m.test(text)) throw new GitError('파일에 충돌 표시(<<<<<<<, =======, >>>>>>>)가 남아 있습니다. 편집기에서 지운 뒤 다시 누르세요', 409);
    } else {
      await action(r.path, ['checkout', `--${side}`, '--', rel], 30_000);
    }
    await action(r.path, ['add', '--', rel], 30_000);
    return finish(r, `${rel} 해결됨`);
  });
}

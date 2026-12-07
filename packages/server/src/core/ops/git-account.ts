/**
 * Git accounts, IntelliJ-style: register who you commit as (name, email) and how a host logs you in
 * (https user + token, or an ssh key), then apply an account to chosen repositories. Applying writes the
 * repository's own git config only (`--local`), never the global one. A token is handed to git's credential
 * helper (`git credential approve`) and is not kept by the app.
 */
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { getDb } from '../../db/index.js';
import { runFile } from '../../platform/process.js';
import { GIT_ENV } from './git-status.js';
import { GitError, action, cleanError, exclusive, explain, gitText, remoteNames, resolveRepo } from './git-ops.js';
import { repoStatus, storeRepoStatus } from './git-status.js';

export interface GitAccount {
  id: string;
  label: string;
  host: string;
  username: string;
  name: string;
  email: string;
  sshKey: string;
}

export interface AccountInput { label: string; host: string; username: string; name: string; email: string; sshKey: string }

const HOST = /^[A-Za-z0-9.-]+(:\d+)?$/;
const noCtl = (s: string) => !/[\r\n\0]/.test(s);

function row(r: Record<string, unknown>): GitAccount {
  return { id: String(r['id']), label: String(r['label']), host: String(r['host']), username: String(r['username']), name: String(r['name']), email: String(r['email']), sshKey: String(r['ssh_key']) };
}

export function listAccounts(): GitAccount[] {
  return getDb().prepare('SELECT * FROM git_account ORDER BY label COLLATE NOCASE').all().map(row);
}

export function getAccount(id: string): GitAccount | null {
  const r = getDb().prepare('SELECT * FROM git_account WHERE id = ?').get(id);
  return r ? row(r) : null;
}

function validate(a: AccountInput): AccountInput {
  const v = { label: a.label.trim(), host: a.host.trim().toLowerCase(), username: a.username.trim(), name: a.name.trim(), email: a.email.trim(), sshKey: a.sshKey.trim() };
  if (!v.label) throw new GitError('계정 이름을 입력하세요');
  if (!v.name) throw new GitError('커밋 작성자 이름을 입력하세요');
  if (!/^[^@\s]+@[^@\s]+$/.test(v.email)) throw new GitError('커밋 작성자 이메일 형식이 올바르지 않습니다');
  if (v.host && !HOST.test(v.host)) throw new GitError('호스트는 github.com 처럼 도메인만 입력하세요 (https:// 는 빼고)');
  if (v.username && !v.host) throw new GitError('로그인 계정을 쓰려면 호스트를 입력하세요');
  if (![v.label, v.username, v.name, v.email, v.sshKey].every(noCtl)) throw new GitError('줄바꿈은 쓸 수 없습니다');
  if (v.sshKey) {
    if (/["']/.test(v.sshKey)) throw new GitError('ssh 키 경로에 따옴표는 쓸 수 없습니다');
    if (!fs.existsSync(v.sshKey) || !fs.statSync(v.sshKey).isFile()) throw new GitError('ssh 키 파일을 찾을 수 없습니다');
  }
  return v;
}

/** Hand a token to the credential helper (Git Credential Manager, keychain, store ...). Not kept by the app. */
export async function storeToken(host: string, username: string, token: string): Promise<void> {
  if (!host || !username) throw new GitError('토큰을 저장하려면 호스트와 로그인 계정이 필요합니다');
  if (!noCtl(token) || token.length > 2000) throw new GitError('토큰 형식이 올바르지 않습니다');
  const input = `protocol=https\nhost=${host}\nusername=${username}\npassword=${token}\n\n`;
  const res = await runFile('git', ['credential', 'approve'], { cwd: process.cwd(), env: GIT_ENV, input, timeoutMs: 15_000 });
  if (res.code !== 0) throw new GitError(`토큰을 저장하지 못했습니다: ${cleanError(res.stderr)}`, 502);
}

export async function forgetToken(host: string, username: string): Promise<void> {
  if (!host || !username) return;
  await runFile('git', ['credential', 'reject'], { cwd: process.cwd(), env: GIT_ENV, input: `protocol=https\nhost=${host}\nusername=${username}\n\n`, timeoutMs: 15_000 }).catch(() => undefined);
}

export async function createAccount(input: AccountInput, token?: string): Promise<GitAccount> {
  const v = validate(input);
  if (token) await storeToken(v.host, v.username, token);
  const id = randomUUID();
  getDb().prepare('INSERT INTO git_account (id, label, host, username, name, email, ssh_key) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, v.label, v.host, v.username, v.name, v.email, v.sshKey);
  return getAccount(id)!;
}

export async function updateAccount(id: string, input: AccountInput, token?: string): Promise<GitAccount> {
  if (!getAccount(id)) throw new GitError('계정을 찾을 수 없습니다', 404);
  const v = validate(input);
  if (token) await storeToken(v.host, v.username, token);
  getDb().prepare('UPDATE git_account SET label = ?, host = ?, username = ?, name = ?, email = ?, ssh_key = ? WHERE id = ?')
    .run(v.label, v.host, v.username, v.name, v.email, v.sshKey, id);
  return getAccount(id)!;
}

export async function deleteAccount(id: string, forget: boolean): Promise<void> {
  const a = getAccount(id);
  if (!a) throw new GitError('계정을 찾을 수 없습니다', 404);
  if (forget) await forgetToken(a.host, a.username);
  getDb().prepare('DELETE FROM git_account WHERE id = ?').run(id);
}

const credKey = (host: string) => `credential.https://${host}.username`;

async function setLocal(cwd: string, key: string, value: string): Promise<void> {
  await action(cwd, ['config', '--local', key, value], 15_000);
}

async function unsetLocal(cwd: string, key: string): Promise<void> {
  // exit code 5 = the key was not set
  await runFile('git', ['config', '--local', '--unset-all', key], { cwd, env: GIT_ENV, timeoutMs: 15_000 });
}

/** Write the account into one repository's local config. */
export async function applyAccount(id: string, repoPath: string): Promise<{ path: string }> {
  const a = getAccount(id);
  if (!a) throw new GitError('계정을 찾을 수 없습니다', 404);
  const r = resolveRepo(repoPath);
  await exclusive(r.path, async () => {
    await setLocal(r.path, 'user.name', a.name);
    await setLocal(r.path, 'user.email', a.email);
    if (a.host && a.username) await setLocal(r.path, credKey(a.host), a.username);
    if (a.sshKey) await setLocal(r.path, 'core.sshCommand', `ssh -i "${a.sshKey.replace(/\\/g, '/')}" -o IdentitiesOnly=yes`);
    else await unsetLocal(r.path, 'core.sshCommand');
  });
  storeRepoStatus(await repoStatus(r));
  return { path: r.path };
}

/** Remove this repository's own account settings so the global ones apply again. */
export async function clearAccount(repoPath: string): Promise<{ path: string }> {
  const r = resolveRepo(repoPath);
  await exclusive(r.path, async () => {
    for (const k of ['user.name', 'user.email', 'core.sshCommand']) await unsetLocal(r.path, k);
    const keys = (await gitText(r.path, ['config', '--local', '--name-only', '--get-regexp', '^credential\\..*\\.username$']).catch(() => '')).split('\n').map((s) => s.trim()).filter(Boolean);
    for (const k of keys) await unsetLocal(r.path, k);
  });
  storeRepoStatus(await repoStatus(r));
  return { path: r.path };
}

/** Ask the remote something harmless (ls-remote) to see whether the login works. Never prompts. */
export async function testRemote(repoPath: string, remote?: string): Promise<{ ok: true; remote: string; heads: number }> {
  const r = resolveRepo(repoPath);
  const names = await remoteNames(r.path);
  const rn = remote ?? (names.includes('origin') ? 'origin' : names[0]);
  if (!rn || !names.includes(rn)) throw new GitError('원격 저장소가 없습니다', 400, 'no-remote');
  const res = await runFile('git', ['ls-remote', '--heads', rn], { cwd: r.path, env: GIT_ENV, timeoutMs: 20_000 });
  const out = `${res.stdout.toString('utf-8')}\n${res.stderr}`;
  if (res.code !== 0) throw new GitError(explain(out), 502);
  return { ok: true, remote: rn, heads: res.stdout.toString('utf-8').split('\n').filter(Boolean).length };
}


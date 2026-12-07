/**
 * Find Git logins this PC can already use in a terminal, so adding an account is one click:
 * hosts and user names from git's `store` credential file, the global commit author, and ssh key files.
 * Read-only. The password / token part of a credential line is dropped at parse time: it is never returned,
 * logged or stored by the app.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runFile } from '../../platform/process.js';
import { GIT_ENV } from './git-status.js';
import { listAccounts } from './git-account.js';

export interface DiscoveredLogin { host: string; username: string; protocol: 'https' | 'http'; source: 'git-credentials'; registered: boolean }
export interface Discovery {
  logins: DiscoveredLogin[];
  identity: { name: string; email: string } | null;
  sshKeys: string[];
}

/** One line of a git-credentials file ("https://user:secret@host") to host + user. The secret is discarded here. */
export function parseCredentialLine(line: string): Omit<DiscoveredLogin, 'source' | 'registered'> | null {
  const s = line.trim();
  if (!s || s.startsWith('#')) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!u.username || !u.host) return null;
  return { host: u.host.toLowerCase(), username: decodeURIComponent(u.username), protocol: u.protocol === 'https:' ? 'https' : 'http' };
}

/** Files the `store` credential helper uses: ~/.git-credentials, or $XDG_CONFIG_HOME/git/credentials. */
function credentialFiles(home: string): string[] {
  const xdg = process.env['XDG_CONFIG_HOME'] || path.join(home, '.config');
  return [path.join(home, '.git-credentials'), path.join(xdg, 'git', 'credentials')];
}

function readLogins(home: string): Omit<DiscoveredLogin, 'registered'>[] {
  const seen = new Set<string>();
  const out: Omit<DiscoveredLogin, 'registered'>[] = [];
  for (const f of credentialFiles(home)) {
    let text = '';
    try { text = fs.readFileSync(f, 'utf-8'); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      const p = parseCredentialLine(line);
      if (!p) continue;
      const key = `${p.host}\n${p.username}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...p, source: 'git-credentials' });
    }
  }
  return out;
}

/** Private key files in ~/.ssh that have a matching .pub (names only; the key contents are never read). */
export function findSshKeys(home: string): string[] {
  const dir = path.join(home, '.ssh');
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names
    .filter((n) => !n.endsWith('.pub') && names.includes(`${n}.pub`))
    .filter((n) => { try { return fs.statSync(path.join(dir, n)).isFile(); } catch { return false; } })
    .map((n) => path.join(dir, n).replace(/\\/g, '/'))
    .sort();
}

async function globalConfig(key: string): Promise<string> {
  const r = await runFile('git', ['config', '--global', '--get', key], { cwd: process.cwd(), env: GIT_ENV, timeoutMs: 10_000 }).catch(() => null);
  return r && r.code === 0 ? r.stdout.toString('utf-8').trim() : '';
}

/** `AIOFFICE_GIT_DISCOVER_HOME` lets tests point at a fixture folder instead of the real home. */
export async function discover(home: string = process.env['AIOFFICE_GIT_DISCOVER_HOME'] || os.homedir()): Promise<Discovery> {
  const have = new Set(listAccounts().map((a) => `${a.host}\n${a.username.toLowerCase()}`));
  const logins = readLogins(home).map((l) => ({ ...l, registered: have.has(`${l.host}\n${l.username.toLowerCase()}`) }));
  const [name, email] = await Promise.all([globalConfig('user.name'), globalConfig('user.email')]);
  return { logins, identity: email ? { name, email } : null, sshKeys: findSshKeys(home) };
}

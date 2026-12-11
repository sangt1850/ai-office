/**
 * Global harness per account. Login accounts run with their own CLAUDE_CONFIG_DIR, so each has its
 * own global CLAUDE.md and settings.json (skills, commands, plugins and transcripts are shared through
 * links to ~/.claude). This compares those files so the user can see drift and copy one over another
 * through the normal diff → approve → write path (target: accountId).
 */
import fs from 'node:fs';
import path from 'node:path';
import { listAccounts } from '../account-service.js';
import { defaultClaudeConfigDir } from '../../claude/transcript.js';
import { pathKey } from '../../platform/paths.js';
import { readText, hashText } from './files.js';

export const COMPARED_FILES = ['CLAUDE.md', 'settings.json'] as const;
export type ComparedFile = typeof COMPARED_FILES[number];

export interface ComparedState { exists: boolean; hash: string; lines: number; mtime: string | null; link: boolean }

export interface AccountDir {
  configDir: string;
  isDefault: boolean;
  /** accounts that run with this config dir; null id = no account (the default folder) */
  accounts: Array<{ id: string | null; name: string }>;
  files: Record<ComparedFile, ComparedState>;
}

export interface AccountsCompare {
  dirs: AccountDir[];
  /** files whose content differs between at least two folders that have it */
  differs: ComparedFile[];
}

/** Config dir an account runs with (same rule as harness contextFor). */
export function accountConfigDir(a: { authType: string; configDir: string | null }): string {
  return a.authType === 'login' && a.configDir ? a.configDir : (process.env['CLAUDE_CONFIG_DIR'] ?? defaultClaudeConfigDir());
}

function state(dir: string, name: ComparedFile): ComparedState {
  const abs = path.join(dir, name);
  const text = readText(abs);
  let link = false;
  let mtime: string | null = null;
  try { const st = fs.lstatSync(abs); link = st.isSymbolicLink(); mtime = fs.statSync(abs).mtime.toISOString(); } catch { /* missing */ }
  return {
    exists: text !== null,
    hash: hashText(text ?? ''),
    lines: text === null ? 0 : text.split(/\r?\n/).length - (text.endsWith('\n') ? 1 : 0),
    mtime,
    link,
  };
}

export function compareAccounts(): AccountsCompare {
  const def = process.env['CLAUDE_CONFIG_DIR'] ?? defaultClaudeConfigDir();
  const byDir = new Map<string, AccountDir>();
  const add = (dir: string, acct: { id: string | null; name: string }) => {
    const k = pathKey(dir);
    let e = byDir.get(k);
    if (!e) {
      e = { configDir: dir, isDefault: pathKey(dir) === pathKey(def), accounts: [], files: { 'CLAUDE.md': state(dir, 'CLAUDE.md'), 'settings.json': state(dir, 'settings.json') } };
      byDir.set(k, e);
    }
    if (acct.id !== null || e.accounts.length === 0) e.accounts.push(acct);
  };
  add(def, { id: null, name: '기본 전역 폴더' });
  for (const a of listAccounts()) {
    const dir = accountConfigDir(a);
    if (!fs.existsSync(dir)) continue;
    const e = byDir.get(pathKey(dir));
    // replace the placeholder name once a real account uses the default folder
    if (e && e.accounts.length === 1 && e.accounts[0]!.id === null) e.accounts = [];
    add(dir, { id: a.id, name: a.name });
  }
  const dirs = [...byDir.values()].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const differs = COMPARED_FILES.filter((f) => new Set(dirs.filter((d) => d.files[f].exists).map((d) => d.files[f].hash)).size > 1);
  return { dirs, differs };
}

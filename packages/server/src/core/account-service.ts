import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/index.js';
import { spawnClaudePty, type IPty } from '../platform/index.js';
import { eventBus } from '../event-bus.js';
import { getDataDir } from '../config.js';
import { readLoginIdentity } from '../claude/login-identity.js';
import type { Account, AccountAuthType } from '@ai-office/shared';

function rowToAccount(row: Record<string, unknown>): Account {
  return {
    id: row['id'] as string,
    name: row['name'] as string,
    provider: row['provider'] as Account['provider'],
    authType: row['auth_type'] as AccountAuthType,
    apiKey: row['api_key'] as string,
    configDir: (row['config_dir'] as string | null) ?? null,
    isDefault: (row['is_default'] as number) === 1,
    createdAt: row['created_at'] as string,
  };
}

export function listAccounts(): Account[] {
  const db = getDb();
  return db.prepare('SELECT * FROM account ORDER BY created_at ASC').all().map(rowToAccount);
}

export function getAccount(id: string): Account | undefined {
  const db = getDb();
  const row = db.prepare('SELECT * FROM account WHERE id = ?').get(id);
  if (!row) return undefined;
  return rowToAccount(row);
}

export function getDefaultAccount(): Account | undefined {
  const db = getDb();
  const row = db.prepare('SELECT * FROM account WHERE is_default = 1').get();
  if (row) return rowToAccount(row);
  const first = db.prepare('SELECT * FROM account ORDER BY created_at ASC LIMIT 1').get();
  if (first) return rowToAccount(first);
  return undefined;
}

export interface CreateAccountInput {
  name: string;
  provider?: string;
  authType: AccountAuthType;
  apiKey?: string;
  configDir?: string;
}

export function createAccount(input: CreateAccountInput): Account {
  const db = getDb();
  const id = randomUUID();

  const count = db.prepare('SELECT COUNT(*) as cnt FROM account').get() as { cnt: number };
  const isDefault = count.cnt === 0 ? 1 : 0;

  db.prepare(
    'INSERT INTO account (id, name, provider, auth_type, api_key, config_dir, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    id,
    input.name,
    input.provider ?? 'claude',
    input.authType,
    input.apiKey ?? '',
    input.configDir ?? null,
    isDefault,
  );

  return getAccount(id)!;
}

export function updateAccount(
  id: string,
  patch: { name?: string; authType?: AccountAuthType; apiKey?: string; configDir?: string | null; isDefault?: boolean },
): Account | undefined {
  const db = getDb();
  const existing = getAccount(id);
  if (!existing) return undefined;

  if (patch.name !== undefined) {
    db.prepare('UPDATE account SET name = ? WHERE id = ?').run(patch.name, id);
  }
  if (patch.authType !== undefined) {
    db.prepare('UPDATE account SET auth_type = ? WHERE id = ?').run(patch.authType, id);
  }
  if (patch.apiKey !== undefined) {
    db.prepare('UPDATE account SET api_key = ? WHERE id = ?').run(patch.apiKey, id);
  }
  if (patch.configDir !== undefined) {
    db.prepare('UPDATE account SET config_dir = ? WHERE id = ?').run(patch.configDir, id);
  }
  if (patch.isDefault === true) {
    db.prepare('UPDATE account SET is_default = 0').run();
    db.prepare('UPDATE account SET is_default = 1 WHERE id = ?').run(id);
  }

  return getAccount(id);
}

export function deleteAccount(id: string): boolean {
  const db = getDb();
  const existing = getAccount(id);
  if (!existing) return false;

  db.prepare('DELETE FROM account WHERE id = ?').run(id);

  if (existing.isDefault) {
    const first = db.prepare('SELECT id FROM account ORDER BY created_at ASC LIMIT 1').get();
    if (first) {
      db.prepare('UPDATE account SET is_default = 1 WHERE id = ?').run((first as { id: string }).id);
    }
  }

  return true;
}

/** Mask API key for client display */
export function maskApiKey(key: string): string {
  if (!key || key.length <= 12) return key ? '****' : '';
  return key.slice(0, 8) + '...' + key.slice(-4);
}

/** Environment variables to inject for a project's account */
export function getProjectAccountEnv(projectId: string): Record<string, string> {
  const db = getDb();
  const row = db.prepare('SELECT account_id FROM project WHERE id = ?').get(projectId);
  if (!row) return {};

  const accountId = row['account_id'] as string | null;
  const account = accountId ? getAccount(accountId) : getDefaultAccount();
  if (!account) return {};

  return getAccountEnv(account);
}

function homeDir(): string {
  return process.env['USERPROFILE'] ?? process.env['HOME'] ?? '';
}

function defaultClaudeConfigDir(): string {
  return path.join(homeDir(), '.claude');
}

function normalizeDir(dir: string): string {
  return path.resolve(dir).replace(/\\/g, '/').replace(/\/+$/, '');
}

/** Which login a config dir holds (null when unknown). */
function loginIdentityOf(configDir: string): string | null {
  const isDefault = normalizeDir(configDir) === normalizeDir(defaultClaudeConfigDir());
  const claudeJson = isDefault ? path.join(homeDir(), '.claude.json') : path.join(configDir, '.claude.json');
  return readLoginIdentity(claudeJson);
}

export function getAccountEnv(account: Account): Record<string, string> {
  const env: Record<string, string> = {};
  if (account.authType === 'api_key' && account.apiKey) {
    env['ANTHROPIC_API_KEY'] = account.apiKey;
  } else if (account.authType === 'login' && account.configDir) {
    // Only set CLAUDE_CONFIG_DIR for non-default paths.
    // Default ~/.claude is used automatically by the CLI.
    const defaultDir = defaultClaudeConfigDir().replace(/\\/g, '/');
    const accountDir = account.configDir.replace(/\\/g, '/');
    if (accountDir !== defaultDir) {
      env['CLAUDE_CONFIG_DIR'] = account.configDir;
    }
  }
  return env;
}

// ---------------------------------------------------------------------------
// Auto-detect existing Claude logins
// ---------------------------------------------------------------------------

export interface DetectedLogin {
  configDir: string;
  subscriptionType: string;
  rateLimitTier: string;
  suggestedName: string;
  alreadyImported: boolean;
}

export function detectLogins(): DetectedLogin[] {
  const results: DetectedLogin[] = [];
  const loginAccounts = listAccounts().filter(a => a.authType === 'login' && a.configDir);
  const importedDirs = new Set(loginAccounts.map(a => normalizeDir(a.configDir!)));
  // The same login can sit in several dirs (~/.claude, leftovers of deleted
  // accounts), so a login counts as imported by identity as well as by path.
  const importedIdentities = new Set(
    loginAccounts.map(a => loginIdentityOf(a.configDir!)).filter((v): v is string => v !== null),
  );
  const seenIdentities = new Set<string>();

  // Scan known locations
  const dirsToCheck: string[] = [];

  // 1. Default ~/.claude
  const defaultDir = defaultClaudeConfigDir();
  dirsToCheck.push(defaultDir);

  // 2. Any accounts we previously created under dataDir/accounts/
  const accountsBase = path.join(getDataDir(), 'accounts');
  if (fs.existsSync(accountsBase)) {
    try {
      for (const entry of fs.readdirSync(accountsBase, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          dirsToCheck.push(path.join(accountsBase, entry.name));
        }
      }
    } catch { /* ignore */ }
  }

  for (const dir of dirsToCheck) {
    const credPath = path.join(dir, '.credentials.json');
    if (!fs.existsSync(credPath)) continue;

    try {
      const raw = JSON.parse(fs.readFileSync(credPath, 'utf-8')) as Record<string, unknown>;
      const oauth = raw['claudeAiOauth'] as Record<string, unknown> | undefined;
      if (!oauth?.['accessToken']) continue;

      const identity = loginIdentityOf(dir);
      // Show each login once, preferring the first dir scanned (~/.claude)
      if (identity) {
        if (seenIdentities.has(identity)) continue;
        seenIdentities.add(identity);
      }

      const subscriptionType = (oauth['subscriptionType'] as string) ?? 'unknown';
      const rateLimitTier = (oauth['rateLimitTier'] as string) ?? '';
      const normalizedDir = dir.replace(/\\/g, '/');

      const subLabel = subscriptionType === 'enterprise' ? 'Enterprise'
        : subscriptionType === 'pro' ? 'Pro'
        : subscriptionType === 'max_5x' ? 'Max 5x'
        : subscriptionType === 'max_20x' ? 'Max 20x'
        : subscriptionType === 'free' ? 'Free'
        : subscriptionType.charAt(0).toUpperCase() + subscriptionType.slice(1);
      const isDefault = normalizedDir === defaultClaudeConfigDir().replace(/\\/g, '/');
      const suggestedName = `Claude ${subLabel}${isDefault ? '' : ' (추가)'}`;

      results.push({
        configDir: normalizedDir,
        subscriptionType,
        rateLimitTier,
        suggestedName,
        alreadyImported: importedDirs.has(normalizeDir(dir)) || (identity !== null && importedIdentities.has(identity)),
      });
    } catch { /* ignore parse errors */ }
  }

  return results;
}

/** Ensure all login accounts have symlinked shared config */
export function ensureAccountSymlinks(): void {
  const accounts = listAccounts();
  for (const account of accounts) {
    if (account.authType === 'login' && account.configDir) {
      const defaultDir = defaultClaudeConfigDir().replace(/\\/g, '/');
      const accountDir = account.configDir.replace(/\\/g, '/');
      if (accountDir !== defaultDir && fs.existsSync(account.configDir)) {
        symlinkSharedConfig(account.configDir);
      }
    }
  }
}

/** Import a detected login as an account */
export function importLogin(configDir: string, name: string): Account {
  return createAccount({
    name,
    authType: 'login',
    configDir,
  });
}

// ---------------------------------------------------------------------------
// Login PTY management
// ---------------------------------------------------------------------------

interface LoginPtyEntry {
  pty: IPty;
  ptyId: string;
  accountId: string;
  dead: boolean;
}

const loginPtys = new Map<string, LoginPtyEntry>();

/** Allocate a config dir for a login account under dataDir/accounts/{id} */
function accountConfigDir(accountId: string): string {
  return path.join(getDataDir(), 'accounts', accountId);
}

/** Replace shared config items with symlinks from default ~/.claude */
function symlinkSharedConfig(targetDir: string): void {
  const sourceDir = defaultClaudeConfigDir();
  if (targetDir.replace(/\\/g, '/') === sourceDir.replace(/\\/g, '/')) return;

  const items = ['skills', 'commands', 'plugins', 'projects', 'settings.json', 'CLAUDE.md'];

  for (const item of items) {
    const src = path.join(sourceDir, item);
    const dst = path.join(targetDir, item);
    if (!fs.existsSync(src)) continue;

    // Skip if already a valid symlink pointing to the right place
    try {
      const lstat = fs.lstatSync(dst);
      if (lstat.isSymbolicLink()) {
        const target = fs.readlinkSync(dst);
        if (path.resolve(target) === path.resolve(src)) continue;
      }
      // Remove existing (dir or file) to replace with symlink
      if (lstat.isDirectory() && !lstat.isSymbolicLink()) {
        fs.rmSync(dst, { recursive: true, force: true });
      } else {
        fs.unlinkSync(dst);
      }
    } catch {
      // dst doesn't exist — fine
    }

    try {
      const stat = fs.statSync(src);
      if (stat.isDirectory()) {
        fs.symlinkSync(src, dst, 'junction');
      } else {
        fs.symlinkSync(src, dst, 'file');
      }
      console.log(`[account] symlinked ${item} → ${src}`);
    } catch (err) {
      try {
        if (fs.statSync(src).isFile()) fs.copyFileSync(src, dst);
      } catch { /* ignore */ }
      console.warn(`[account] symlink failed for ${item}:`, err);
    }
  }
}

/**
 * Start a `claude login` PTY for a new login-type account.
 * Creates the account in DB, spawns the PTY, returns ptyId.
 */
export function startLoginPty(
  name: string,
  opts: { cols: number; rows: number },
): { accountId: string; ptyId: string } {
  const id = randomUUID();
  const configDir = accountConfigDir(id);
  fs.mkdirSync(configDir, { recursive: true });
  symlinkSharedConfig(configDir);

  // Create account in DB (login type, with configDir)
  const db = getDb();
  const count = db.prepare('SELECT COUNT(*) as cnt FROM account').get() as { cnt: number };
  const isDefault = count.cnt === 0 ? 1 : 0;

  db.prepare(
    'INSERT INTO account (id, name, provider, auth_type, api_key, config_dir, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, name, 'claude', 'login', '', configDir, isDefault);

  const ptyId = randomUUID();

  const ptyProcess = spawnClaudePty(
    ['login'],
    {
      cwd: configDir,
      cols: opts.cols,
      rows: opts.rows,
      env: { CLAUDE_CONFIG_DIR: configDir },
    },
  );

  const entry: LoginPtyEntry = { pty: ptyProcess, ptyId, accountId: id, dead: false };
  loginPtys.set(ptyId, entry);

  console.log(`[account] login pty started ptyId=${ptyId.slice(0, 8)} accountId=${id.slice(0, 8)}`);

  ptyProcess.onData((data: string) => {
    eventBus.emit('ws:pty:output', { ptyId, data });
  });

  ptyProcess.onExit(({ exitCode }) => {
    console.log(`[account] login pty exited ptyId=${ptyId.slice(0, 8)} exitCode=${exitCode}`);
    entry.dead = true;
    loginPtys.delete(ptyId);
    // Re-apply symlinks after login (CLI may have created its own copies)
    symlinkSharedConfig(configDir);
    eventBus.emit('ws:broadcast', { type: 'account.login_done', ptyId, accountId: id, exitCode });
  });

  return { accountId: id, ptyId };
}

/** Write to a login PTY (for user input). */
export function writeLoginPty(ptyId: string, data: string): void {
  const entry = loginPtys.get(ptyId);
  if (!entry || entry.dead) return;
  entry.pty.write(data);
}

/** Resize a login PTY. */
export function resizeLoginPty(ptyId: string, cols: number, rows: number): void {
  const entry = loginPtys.get(ptyId);
  if (!entry || entry.dead) return;
  entry.pty.resize(cols, rows);
}

/** Cancel a login PTY and delete the account. */
export function cancelLoginPty(ptyId: string): void {
  const entry = loginPtys.get(ptyId);
  if (!entry) return;

  if (!entry.dead) {
    entry.dead = true;
    try { entry.pty.write('\x03'); } catch { /* ignore */ }
  }
  loginPtys.delete(ptyId);

  // Delete the incomplete account
  deleteAccount(entry.accountId);
}

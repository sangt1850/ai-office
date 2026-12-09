import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetConfig } from '../config.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-account-'));
const dataDir = path.join(root, 'data');
const home = path.join(root, 'home');
const savedEnv = { USERPROFILE: process.env['USERPROFILE'], HOME: process.env['HOME'] };

function writeLogin(configDir: string, claudeJsonPath: string, accountUuid: string): void {
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, '.credentials.json'), JSON.stringify({
    claudeAiOauth: { accessToken: 'x', subscriptionType: 'team' },
  }));
  fs.writeFileSync(claudeJsonPath, JSON.stringify({
    oauthAccount: { accountUuid, organizationUuid: 'org-1' },
  }));
}

beforeAll(() => {
  fs.mkdirSync(dataDir, { recursive: true });
  process.env['AI_OFFICE_DATA_DIR'] = dataDir;
  process.env['USERPROFILE'] = home;
  process.env['HOME'] = home;
  resetConfig();
});

afterAll(async () => {
  const { closeDb } = await import('../db/index.js');
  closeDb();
  process.env['USERPROFILE'] = savedEnv.USERPROFILE;
  process.env['HOME'] = savedEnv.HOME;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('detectLogins', () => {
  it('treats the same login in another dir as already imported', async () => {
    const { detectLogins, importLogin } = await import('./account-service.js');

    // Same login (acc-A) in ~/.claude, a registered account dir and a leftover dir
    writeLogin(path.join(home, '.claude'), path.join(home, '.claude.json'), 'acc-A');
    const registered = path.join(dataDir, 'accounts', 'registered');
    writeLogin(registered, path.join(registered, '.claude.json'), 'acc-A');
    const leftover = path.join(dataDir, 'accounts', 'leftover');
    writeLogin(leftover, path.join(leftover, '.claude.json'), 'acc-A');
    // A different login (acc-B)
    const other = path.join(dataDir, 'accounts', 'other');
    writeLogin(other, path.join(other, '.claude.json'), 'acc-B');

    importLogin(registered.replace(/\\/g, '/'), 'Team');

    const detected = detectLogins();
    // acc-A shows once (from ~/.claude) and is marked imported; acc-B is new
    expect(detected).toHaveLength(2);
    expect(detected.filter(d => !d.alreadyImported).map(d => path.basename(d.configDir))).toEqual(['other']);
  });
});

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

describe('symlinkSharedConfig (never destroys account data)', () => {
  function setup(name: string): { src: string; dst: string } {
    const src = path.join(root, `share-${name}`, 'src');
    const dst = path.join(root, `share-${name}`, 'dst');
    fs.mkdirSync(path.join(src, 'skills', 'a'), { recursive: true });
    fs.writeFileSync(path.join(src, 'skills', 'a', 'SKILL.md'), 'shared skill');
    fs.mkdirSync(path.join(src, 'commands'), { recursive: true });
    fs.writeFileSync(path.join(src, 'commands', 'c.md'), 'shared command');
    fs.writeFileSync(path.join(src, 'CLAUDE.md'), 'global rules');
    fs.writeFileSync(path.join(src, 'settings.json'), '{"from":"global"}');
    fs.mkdirSync(dst, { recursive: true });
    return { src, dst };
  }

  it('keeps existing files and copies missing ones once', async () => {
    const { symlinkSharedConfig } = await import('./account-service.js');
    const { src, dst } = setup('files');
    fs.writeFileSync(path.join(dst, 'CLAUDE.md'), 'account own rules');
    symlinkSharedConfig(dst, src);
    expect(fs.readFileSync(path.join(dst, 'CLAUDE.md'), 'utf-8')).toBe('account own rules');
    expect(fs.lstatSync(path.join(dst, 'settings.json')).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(dst, 'settings.json'), 'utf-8')).toBe('{"from":"global"}');

    // The copy is the account's own from now on: later runs never overwrite it
    fs.writeFileSync(path.join(dst, 'settings.json'), '{"from":"account"}');
    fs.writeFileSync(path.join(src, 'settings.json'), '{"from":"global v2"}');
    symlinkSharedConfig(dst, src);
    expect(fs.readFileSync(path.join(dst, 'settings.json'), 'utf-8')).toBe('{"from":"account"}');
    expect(fs.readFileSync(path.join(dst, 'CLAUDE.md'), 'utf-8')).toBe('account own rules');
  });

  it('keeps a non-empty real folder, links an empty or missing one', async () => {
    const { symlinkSharedConfig } = await import('./account-service.js');
    const { src, dst } = setup('dirs');
    fs.mkdirSync(path.join(dst, 'skills', 'mine'), { recursive: true });
    fs.writeFileSync(path.join(dst, 'skills', 'mine', 'SKILL.md'), 'account skill');
    fs.mkdirSync(path.join(dst, 'commands'));
    symlinkSharedConfig(dst, src);

    expect(fs.lstatSync(path.join(dst, 'skills')).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(path.join(dst, 'skills', 'mine', 'SKILL.md'), 'utf-8')).toBe('account skill');
    expect(fs.existsSync(path.join(dst, 'skills', 'a'))).toBe(false);

    expect(fs.lstatSync(path.join(dst, 'commands')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(dst, 'commands', 'c.md'), 'utf-8')).toBe('shared command');

    // A valid link is kept as is on the next run
    symlinkSharedConfig(dst, src);
    expect(fs.lstatSync(path.join(dst, 'commands')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(src, 'commands', 'c.md'), 'utf-8')).toBe('shared command');
  });

  it('replaces a broken link', async () => {
    const { symlinkSharedConfig } = await import('./account-service.js');
    const { linkDir } = await import('../platform/paths.js');
    const { src, dst } = setup('broken');
    const gone = path.join(root, 'share-broken', 'gone');
    fs.mkdirSync(gone);
    linkDir(gone, path.join(dst, 'skills'));
    fs.rmSync(gone, { recursive: true });
    symlinkSharedConfig(dst, src);
    expect(fs.readFileSync(path.join(dst, 'skills', 'a', 'SKILL.md'), 'utf-8')).toBe('shared skill');
  });
});

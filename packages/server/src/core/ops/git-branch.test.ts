import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkRef, parseLog } from './git-ops.js';
import { parseTrack, recentBranches } from './git-branch.js';
import { forgetToken, storeToken } from './git-account.js';

describe('parseTrack', () => {
  it('reads ahead / behind / gone from for-each-ref', () => {
    expect(parseTrack('')).toEqual({ ahead: 0, behind: 0, gone: false });
    expect(parseTrack('ahead 2')).toEqual({ ahead: 2, behind: 0, gone: false });
    expect(parseTrack('behind 3')).toEqual({ ahead: 0, behind: 3, gone: false });
    expect(parseTrack('ahead 2, behind 1')).toEqual({ ahead: 2, behind: 1, gone: false });
    expect(parseTrack('gone')).toEqual({ ahead: 0, behind: 0, gone: true });
  });
});

describe('recentBranches', () => {
  it('lists switched-to branches newest first, local ones only, without duplicates', () => {
    const reflog = [
      'checkout: moving from main to feature/a',
      'commit: x',
      'checkout: moving from develop to main',
      'checkout: moving from 1a2b3c4 to develop',
      'checkout: moving from feature/a to main',
      'checkout: moving from gone-branch to main',
    ].join('\n');
    expect(recentBranches(reflog, ['main', 'develop', 'feature/a'])).toEqual(['feature/a', 'main', 'develop']);
    expect(recentBranches(reflog, ['main', 'develop', 'feature/a'], 2)).toEqual(['feature/a', 'main']);
    expect(recentBranches('', ['main'])).toEqual([]);
  });
});

describe('checkRef', () => {
  it('accepts normal branch names', () => {
    for (const n of ['main', 'feature/x', 'origin/dev', 'release-1.2', 'fix#12', 'a_b']) expect(checkRef(n)).toBe(n);
  });
  it('rejects option-like and odd names', () => {
    for (const n of ['-D', '--force', '', 'a..b', 'x/', 'a b', 'a;b', 'x.lock', '$(x)', '/abs']) expect(() => checkRef(n)).toThrow();
  });
});

describe('parseLog', () => {
  it('splits records and refs', () => {
    const rec = (h: string, parents: string, refs: string, subject: string) => `${h}\x1f${parents}\x1f An\x1fa@b\x1f2026-01-01T00:00:00+00:00\x1f${refs}\x1f${subject}\x1e`;
    const out = parseLog(`${rec('a'.repeat(40), 'b'.repeat(40), 'HEAD -> main, origin/main', 'one')}\n${rec('b'.repeat(40), '', '', 'two')}`);
    expect(out).toHaveLength(2);
    expect(out[0]!.refs).toEqual(['HEAD -> main', 'origin/main']);
    expect(out[0]!.parents).toEqual(['b'.repeat(40)]);
    expect(out[1]!.parents).toEqual([]);
    expect(out[1]!.subject).toBe('two');
  });
});

describe('git account token', () => {
  let dir = '';
  let prev: string | undefined;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-cred-'));
    const cfg = path.join(dir, 'gitconfig');
    fs.writeFileSync(cfg, `[credential]\n\thelper = store --file ${path.join(dir, 'creds').split(path.sep).join('/')}\n`);
    prev = process.env['GIT_CONFIG_GLOBAL'];
    process.env['GIT_CONFIG_GLOBAL'] = cfg;
    process.env['GIT_CONFIG_NOSYSTEM'] = '1'; // no machine-wide credential manager in the test
  });
  afterAll(() => {
    if (prev === undefined) delete process.env['GIT_CONFIG_GLOBAL']; else process.env['GIT_CONFIG_GLOBAL'] = prev;
    delete process.env['GIT_CONFIG_NOSYSTEM'];
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* temp dir still locked by git on Windows */ }
  });

  // read what the "store" helper keeps (git credential fill could end up prompting once nothing is stored)
  const stored = (): string => {
    try { return fs.readFileSync(path.join(dir, 'creds'), 'utf-8'); } catch { return ''; }
  };

  it('hands the token to the credential helper and can remove it again', { timeout: 30_000 }, async () => {
    await storeToken('git.corp.test', 'kim', 'secret-token');
    expect(stored()).toContain('secret-token');
    await forgetToken('git.corp.test', 'kim');
    expect(stored()).not.toContain('secret-token');
  });

  it('refuses a token with a line break', async () => {
    await expect(storeToken('git.corp.test', 'kim', 'a\nhost=evil')).rejects.toThrow();
  });
});

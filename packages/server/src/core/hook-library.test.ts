import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';

const LIB = path.resolve(import.meta.dirname, '..', '..', 'hook-library');

function runHook(script: string, input: unknown, args: string[] = [], env: Record<string, string> = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AIOFFICE_'))) as Record<string, string>;
  const r = spawnSync(process.execPath, [path.join(LIB, script), ...args], { input: JSON.stringify(input), encoding: 'utf8', env: { ...base, ...env }, timeout: 30000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
const b64 = (s: string) => `b64:${Buffer.from(s).toString('base64')}`;

let dataDir = '';
let mod: typeof import('./hook-library.js');
let boot: typeof import('./bootstrap.js');
beforeAll(async () => {
  dataDir = tempDir('hl');
  process.env['AI_OFFICE_DATA_DIR'] = dataDir;
  resetConfig();
  mod = await import('./hook-library.js');
  boot = await import('./bootstrap.js');
});
afterAll(async () => { (await import('../db/index.js')).closeDb(); rm(dataDir); });

describe('guard-dangerous', async () => {
  const { verdict } = await import(path.join(LIB, 'guard-dangerous.mjs').replace(/\\/g, '/').replace(/^([A-Za-z]):/, 'file:///$1:')) as { verdict(c: string): string | null };
  it.each([
    ['git push origin main', true], ['git push', true], ['cd a && git push -f', true], ['echo "x"; git push', true],
    ['rm -rf build', true], ['rm -fr x', true], ['rm -r -f x', true], ['rm -f a.txt', false], ['rm build/a.txt', false],
    ['psql -c "DROP TABLE users"', true], ['truncate table logs', true], ['git reset --hard HEAD~1', true],
    ['Remove-Item -Recurse dist', true], ['git status', false], ['git pull', false], ['npm run push-docs', false], ['echo pushing', false],
  ])('%s → blocked=%s', (cmd, blocked) => {
    expect(verdict(cmd) !== null).toBe(blocked);
  });
  it('script: exit 2 with reason for Bash push, exit 0 otherwise', () => {
    const b = runHook('guard-dangerous.mjs', { tool_name: 'Bash', tool_input: { command: 'git push origin main' } });
    expect(b.code).toBe(2);
    expect(b.stderr).toContain('git push');
    expect(runHook('guard-dangerous.mjs', { tool_name: 'Bash', tool_input: { command: 'ls' } }).code).toBe(0);
    expect(runHook('guard-dangerous.mjs', { tool_name: 'Read', tool_input: { file_path: 'git push' } }).code).toBe(0);
    expect(runHook('guard-dangerous.mjs', 'garbage').code).toBe(0);
  });
});

describe('guard-secrets', async () => {
  const { verdict } = await import(path.join(LIB, 'guard-secrets.mjs').replace(/\\/g, '/').replace(/^([A-Za-z]):/, 'file:///$1:')) as { verdict(t: string, i: Record<string, unknown>): string | null };
  it.each([
    ['Read', { file_path: '/p/.env' }, true], ['Read', { file_path: 'C:\\p\\.env.local' }, true], ['Read', { file_path: '/p/.env.example' }, false],
    ['Edit', { file_path: '/p/certs/server.pem' }, true], ['Read', { file_path: '/home/u/.ssh/id_rsa' }, true], ['Read', { file_path: '/home/u/.ssh/id_rsa.pub' }, false],
    ['Read', { file_path: '/p/src/environment.ts' }, false], ['Read', { file_path: '/p/secrets/db.txt' }, true], ['Write', { file_path: '/p/key.ts' }, false],
    ['Bash', { command: 'cat .env' }, true], ['Bash', { command: 'type config\\.env.production' }, true], ['Bash', { command: 'cp .env.example .env.sample' }, false],
    ['Bash', { command: 'ls -la' }, false], ['Bash', { command: 'openssl x509 -in server.pem' }, true],
  ])('%s %o → blocked=%s', (tool, input, blocked) => {
    expect(verdict(tool, input) !== null).toBe(blocked);
  });
  it('script exit codes', () => {
    expect(runHook('guard-secrets.mjs', { tool_name: 'Read', tool_input: { file_path: '/x/.env' } }).code).toBe(2);
    expect(runHook('guard-secrets.mjs', { tool_name: 'Read', tool_input: { file_path: '/x/a.ts' } }).code).toBe(0);
  });
});

describe('auto-check', () => {
  const ok = `"${process.execPath}" -e "process.exit(0)"`;
  const bad = `"${process.execPath}" -e "console.log('error TS2322: nope'); process.exit(1)"`;
  it('runs only for matching extensions and reports failures on stderr with exit 2', () => {
    expect(runHook('auto-check.mjs', { tool_input: { file_path: '/p/a.md' }, cwd: process.cwd() }, ['aioffice:auto-check', 'ts,tsx', '--', b64(bad)]).code).toBe(0);
    expect(runHook('auto-check.mjs', { tool_input: { file_path: '/p/a.ts' }, cwd: process.cwd() }, ['aioffice:auto-check', 'ts,tsx', '--', b64(ok)]).code).toBe(0);
    const r = runHook('auto-check.mjs', { tool_input: { file_path: '/p/a.ts' }, cwd: process.cwd() }, ['aioffice:auto-check', 'ts,tsx', '--', b64(bad)]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('error TS2322');
    // * = every extension
    expect(runHook('auto-check.mjs', { tool_input: { file_path: '/p/a.md' }, cwd: process.cwd() }, ['aioffice:auto-check', '*', '--', b64(bad)]).code).toBe(2);
    // no command → no-op
    expect(runHook('auto-check.mjs', { tool_input: { file_path: '/p/a.ts' } }, ['aioffice:auto-check', 'ts']).code).toBe(0);
  });
});

describe('test-gate', () => {
  const failing = `"${process.execPath}" -e "console.log('1 test failed; see output'); process.exit(1)"`;
  it('blocks once with JSON when tests fail and the tree changed; never when stop_hook_active', () => {
    const repo = tempDir('gate');
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo });
      // clean tree → allowed without running tests
      expect(runHook('test-gate.mjs', { cwd: repo, stop_hook_active: false }, ['aioffice:test-gate', '--', b64(failing)]).stdout).toBe('');
      fs.writeFileSync(path.join(repo, 'a.txt'), 'x');
      const r = runHook('test-gate.mjs', { cwd: repo, stop_hook_active: false }, ['aioffice:test-gate', '--', b64(failing)]);
      expect(r.code).toBe(0);
      const out = JSON.parse(r.stdout);
      expect(out.decision).toBe('block');
      expect(out.reason).toContain('1 test failed; see output');
      const second = runHook('test-gate.mjs', { cwd: repo, stop_hook_active: true }, ['aioffice:test-gate', '--', b64(failing)]);
      expect(second).toMatchObject({ code: 0, stdout: '' });
      const pass = runHook('test-gate.mjs', { cwd: repo }, ['aioffice:test-gate', '--', b64(`"${process.execPath}" -e "process.exit(0)"`)]);
      expect(pass.stdout).toBe('');
    } finally { rm(repo); }
  }, 20_000); // slow under full-suite load
});

describe('catalog / install preview', () => {
  it('libraryCommand encodes the configured command safely', () => {
    const c = mod.libraryCommand('test-gate', { command: `node -e "console.log('a; b')"` });
    expect(c).toMatch(/aioffice:test-gate -- b64:/);
    expect(mod.parseInstalled('test-gate', c).command).toBe(`node -e "console.log('a; b')"`);
    const a = mod.libraryCommand('auto-check', { command: 'pnpm typecheck', exts: 'ts, tsx;rm' });
    expect(a).toContain('aioffice:auto-check ts,tsxrm -- b64:');
    expect(mod.parseInstalled('auto-check', a)).toEqual({ command: 'pnpm typecheck', exts: 'ts,tsxrm' });
    expect(mod.libraryCommand('guard-dangerous')).toMatch(/guard-dangerous\.mjs" aioffice:guard-dangerous$/);
    expect(fs.existsSync(path.join(dataDir, 'hooks', 'lib.mjs'))).toBe(true);
  });

  it('withLibraryHook adds/removes one group and keeps user hooks', () => {
    const hook = mod.CATALOG.find((h) => h.id === 'guard-dangerous')!;
    const user = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'mine' }] }] }, model: 'x' };
    const on = mod.withLibraryHook(user, hook, 'node g.mjs aioffice:guard-dangerous');
    const pre = (on['hooks'] as Record<string, unknown[]>)['PreToolUse']!;
    expect(pre).toHaveLength(2);
    expect(mod.withLibraryHook(on, hook, 'node g.mjs aioffice:guard-dangerous')).toEqual(on);
    expect(mod.withLibraryHook(on, hook, null)).toEqual(user);
  });

  it('preview, status and defaults on a project folder', () => {
    const root = tempDir('hlp');
    try {
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'vitest', typecheck: 'tsc' } }));
      fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
      expect(mod.detectDefaults(root)).toEqual({ autoCheck: { command: 'pnpm typecheck', exts: 'ts,tsx,vue' }, testGate: 'pnpm test' });
      expect(() => mod.previewLibraryToggle(root, 'test-gate', true, {})).toThrow(/명령/);
      expect(() => mod.previewLibraryToggle(root, 'test-gate', true, { command: 'a\nb' })).toThrow(/한 줄/);
      const pv = mod.previewLibraryToggle(root, 'test-gate', true, { command: 'pnpm test' });
      expect(pv.key).toBe('project:.claude/settings.local.json');
      expect(pv.before).toBe('');
      fs.mkdirSync(path.join(root, '.claude'));
      fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), pv.after);
      const st = mod.libraryStatus('p-x', root);
      expect(st.find((s) => s.id === 'test-gate')).toMatchObject({ installed: true, command: 'pnpm test', defaultCommand: 'pnpm test' });
      expect(st.find((s) => s.id === 'guard-dangerous')).toMatchObject({ installed: false, firedCount: 0 });
      mod.recordLibraryFire('p-x', 't', 'guard-dangerous', 'git push');
      expect(mod.libraryStatus('p-x', root).find((s) => s.id === 'guard-dangerous')!.firedCount).toBe(1);
      const off = mod.previewLibraryToggle(root, 'test-gate', false, {});
      expect(JSON.parse(off.after)).toEqual({});
    } finally { rm(root); }
  });

  it('gradle projects default to gradlew', () => {
    const root = tempDir('gr');
    try {
      fs.writeFileSync(path.join(root, 'gradlew'), '');
      const d = mod.detectDefaults(root);
      expect(d.autoCheck?.command).toMatch(/gradlew compileJava -q$/);
      expect(d.testGate).toMatch(/gradlew test -q$/);
    } finally { rm(root); }
  });
});

describe('bootstrap templates', () => {
  it('memory template stays under 60 lines and lists structure and commands', () => {
    const units = [{ name: 'api', path: '/p/api', rel: 'api', stack: 'java' }, { name: 'web', path: '/p/web', rel: 'web', stack: 'vue' }];
    const cmds = [{ unit: 'api', label: 'test', command: './gradlew test' }, { unit: 'web', label: 'lint', command: 'pnpm lint' }];
    const t = boot.memoryTemplate('shop', units, cmds);
    expect(t.split('\n').length).toBeLessThanOrEqual(60);
    expect(t).toContain('- api  Java/Spring');
    expect(t).toContain('- web: pnpm lint');
  });
});

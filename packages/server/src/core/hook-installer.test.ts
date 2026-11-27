import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';
import {
  STATUS_EVENTS,
  STATUS_MARKER,
  withStatusHook,
  withoutMarker,
  hasStatusHook,
  installStatusHook,
  uninstallStatusHook,
  isStatusHookInstalled,
  previewStatusHook,
  ensureLocalIgnored,
  ensureStatusScript,
  localSettingsPath,
} from './hook-installer.js';

let dataDir = '';
const savedGitGlobal = process.env['GIT_CONFIG_GLOBAL'];
beforeAll(() => {
  dataDir = tempDir('hookdata');
  process.env['AI_OFFICE_DATA_DIR'] = dataDir;
  // Isolate from the developer's global gitignore
  const emptyGlobal = path.join(dataDir, 'empty.gitconfig');
  fs.writeFileSync(emptyGlobal, '');
  process.env['GIT_CONFIG_GLOBAL'] = emptyGlobal;
  process.env['GIT_CONFIG_NOSYSTEM'] = '1';
  process.env['XDG_CONFIG_HOME'] = dataDir;
  resetConfig();
});
afterAll(() => {
  if (savedGitGlobal === undefined) delete process.env['GIT_CONFIG_GLOBAL'];
  else process.env['GIT_CONFIG_GLOBAL'] = savedGitGlobal;
  rm(dataDir);
});

const CMD = `node "/x/status-report.mjs" ${STATUS_MARKER}`;

describe('withStatusHook (pure merge)', () => {
  const userSettings = {
    permissions: { allow: ['Bash(pnpm test)'] },
    model: 'sonnet',
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node guard.js' }] }],
    },
  };

  it('adds one entry per status event and keeps everything else', () => {
    const out = withStatusHook(userSettings, CMD);
    expect(out['permissions']).toEqual(userSettings.permissions);
    expect(out['model']).toBe('sonnet');
    const hooks = out['hooks'] as Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>;
    for (const e of STATUS_EVENTS) {
      expect(hooks[e]!.filter((g) => g.hooks.some((h) => h.command.includes(STATUS_MARKER)))).toHaveLength(1);
    }
    expect(hooks['Stop']![0]!.hooks[0]!.command).toBe('say done');
    expect(hooks['PreToolUse']).toEqual(userSettings.hooks.PreToolUse);
    expect(hooks['PostToolUse']!.at(-1)!.matcher).toBe('*');
    expect(hasStatusHook(out)).toBe(true);
  });

  it('is idempotent', () => {
    const once = withStatusHook(userSettings, CMD);
    const twice = withStatusHook(once, CMD);
    expect(twice).toEqual(once);
  });

  it('updates an old command path instead of duplicating', () => {
    const old = withStatusHook({}, `node "/old/status-report.mjs" ${STATUS_MARKER}`);
    const updated = withStatusHook(old, CMD);
    const stop = (updated['hooks'] as Record<string, Array<{ hooks: Array<{ command: string }> }>>)['Stop']!;
    expect(stop).toHaveLength(1);
    expect(stop[0]!.hooks[0]!.command).toBe(CMD);
  });

  it('withoutMarker removes only our entries and empty containers', () => {
    const installed = withStatusHook(userSettings, CMD);
    const removed = withoutMarker(installed, STATUS_MARKER);
    expect(removed).toEqual(userSettings);
    expect(withoutMarker(withStatusHook({}, CMD), STATUS_MARKER)).toEqual({});
  });

  it('does not touch non-array hook values', () => {
    const weird = { hooks: { Stop: 'not-an-array' } };
    expect(withoutMarker(weird, STATUS_MARKER)).toEqual(weird);
  });
});

describe('install / uninstall on disk', () => {
  it('creates .claude/settings.local.json, then removes our entries', () => {
    const root = tempDir('proj');
    try {
      expect(isStatusHookInstalled(root)).toBe(false);
      installStatusHook(root);
      const file = localSettingsPath(root);
      expect(fs.existsSync(file)).toBe(true);
      expect(isStatusHookInstalled(root)).toBe(true);
      const text = fs.readFileSync(file, 'utf-8');
      expect(text.endsWith('\n')).toBe(true);
      expect(text).toContain(STATUS_MARKER);
      // script was copied into the data dir and the command points to it
      const script = ensureStatusScript();
      expect(fs.existsSync(script)).toBe(true);
      expect(text).toContain(script);

      uninstallStatusHook(root);
      expect(isStatusHookInstalled(root)).toBe(false);
      expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({});
    } finally {
      rm(root);
    }
  });

  it('preserves user keys in an existing file', () => {
    const root = tempDir('proj');
    try {
      const file = localSettingsPath(root);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ permissions: { deny: ['Read(.env)'] }, env: { A: '1' } }));
      installStatusHook(root);
      uninstallStatusHook(root);
      expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({ permissions: { deny: ['Read(.env)'] }, env: { A: '1' } });
    } finally {
      rm(root);
    }
  });

  it('refuses to overwrite invalid JSON', () => {
    const root = tempDir('proj');
    try {
      const file = localSettingsPath(root);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{ broken');
      expect(() => installStatusHook(root)).toThrow(/Invalid JSON/);
      expect(fs.readFileSync(file, 'utf-8')).toBe('{ broken');
      expect(isStatusHookInstalled(root)).toBe(false);
    } finally {
      rm(root);
    }
  });

  it('preview shows before/after without writing', () => {
    const root = tempDir('proj');
    try {
      const p = previewStatusHook(root, true);
      expect(p.before).toBe('');
      expect(p.after).toContain(STATUS_MARKER);
      expect(fs.existsSync(localSettingsPath(root))).toBe(false);
    } finally {
      rm(root);
    }
  });

  it('uninstall on a folder without settings is a no-op', () => {
    const root = tempDir('proj');
    try {
      uninstallStatusHook(root);
      expect(fs.existsSync(localSettingsPath(root))).toBe(false);
    } finally {
      rm(root);
    }
  });
});

describe('ensureLocalIgnored', () => {
  it('adds personal files to .git/info/exclude once, only for git repos', () => {
    const root = tempDir('git');
    try {
      expect(ensureLocalIgnored(root)).toEqual([]);
      execFileSync('git', ['init', '-q'], { cwd: root });
      const added = ensureLocalIgnored(root);
      expect(added).toEqual(['.claude/settings.local.json', 'CLAUDE.local.md']);
      expect(ensureLocalIgnored(root)).toEqual([]);
      const exclude = fs.readFileSync(path.join(root, '.git', 'info', 'exclude'), 'utf-8');
      expect(exclude).toContain('.claude/settings.local.json');
    } finally {
      rm(root);
    }
  });

  it('skips files already ignored by .gitignore', () => {
    const root = tempDir('git');
    try {
      execFileSync('git', ['init', '-q'], { cwd: root });
      fs.writeFileSync(path.join(root, '.gitignore'), '.claude/settings.local.json\n');
      expect(ensureLocalIgnored(root)).toEqual(['CLAUDE.local.md']);
    } finally {
      rm(root);
    }
  });
});

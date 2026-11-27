import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { recommendMode, inspectFolder } from './project-inspect.js';
import { terminalArgs } from './terminal-service.js';
import { tempDir, rm } from '../test-utils.js';

describe('recommendMode', () => {
  it.each([
    [false, 0, false, 'team'],
    [true, 0, false, 'team'],
    [true, 1, true, 'team'],
    [true, 2, false, 'personal'],
    [true, 5, true, 'personal'],
    [true, 0, true, 'personal'],
  ] as const)('git=%s authors=%s remote=%s → %s', (g, a, r, mode) => {
    expect(recommendMode(g, a, r).mode).toBe(mode);
  });
});

describe('inspectFolder', () => {
  it('counts commit authors in a git repo', () => {
    const d = tempDir('insp');
    try {
      const g = (...args: string[]) => execFileSync('git', args, { cwd: d, stdio: 'ignore' });
      g('init', '-q');
      for (const [i, email] of ['a@x.com', 'b@x.com', 'a@x.com'].entries()) {
        fs.writeFileSync(path.join(d, `f${i}.txt`), String(i));
        g('add', '.');
        g('-c', `user.email=${email}`, '-c', 'user.name=n', 'commit', '-q', '-m', `c${i}`);
      }
      fs.writeFileSync(path.join(d, 'CLAUDE.md'), '# x');
      const r = inspectFolder(d);
      expect(r).toMatchObject({ exists: true, isGit: true, authorCount: 2, recommendedMode: 'personal', hasClaudeMd: true, hasClaudeDir: false });
    } finally {
      rm(d);
    }
  });

  it('reports a missing folder', () => {
    expect(inspectFolder('Z:/nope/nope').exists).toBe(false);
  });
});

describe('terminalArgs', () => {
  it('builds args from config and resume id', () => {
    expect(terminalArgs({ model: '', extraArgs: [] })).toEqual([]);
    expect(terminalArgs({ model: 'sonnet', extraArgs: ['--verbose'] })).toEqual(['--model', 'sonnet', '--verbose']);
    expect(terminalArgs({ model: '', extraArgs: [], resumeSessionId: '9349763c-b1db-4522-bb5f-f5d8099a69ef' }))
      .toEqual(['--resume', '9349763c-b1db-4522-bb5f-f5d8099a69ef']);
    expect(() => terminalArgs({ model: '', extraArgs: [], resumeSessionId: 'latest' })).toThrow();
  });
});

describe('splitCommandLine', async () => {
  const { splitCommandLine } = await import('../platform/index.js');
  it('honors quotes', () => {
    expect(splitCommandLine('node --import tsx/esm /a/b.ts')).toEqual(['node', '--import', 'tsx/esm', '/a/b.ts']);
    expect(splitCommandLine('"C:/Program Files/nodejs/node.exe" "C:/x y/tty.mjs"')).toEqual(['C:/Program Files/nodejs/node.exe', 'C:/x y/tty.mjs']);
    expect(splitCommandLine('  a   ""  b ')).toEqual(['a', '', 'b']);
  });
});

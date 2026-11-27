import { describe, it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { matchBash, matchPath, parseRule, mergeSettings, checkPermission } from './effective.js';
import { validateMemory, validateSkill, validateCommand, validateSettings, estimateTokens } from './validate.js';
import { classifyKey, listProjectFiles, listGlobalFiles, skillKey } from './files.js';
import { parseFrontmatter } from './frontmatter.js';
import { parseAssistReply, buildAssistPrompt } from './assist.js';
import { tempDir, rm } from '../../test-utils.js';

describe('matchBash (docs: code.claude.com/docs/en/permissions)', () => {
  it.each([
    ['npm run test *', 'npm run test', true],
    ['npm run test *', 'npm run test --watch', true],
    ['npm run test *', 'npm run testing', false],
    ['ls*', 'lsof', true],
    ['ls:*', 'ls -la', true],
    ['ls:*', 'lsof', false],
    ['git push:*', 'git push origin main', true],
    ['git push:*', 'git pushx', false],
    ['git status', 'git status', true],
    ['git status', 'git status -s', false],
    ['rm -rf *', 'rm -rf build', true],
    ['* --version', 'node --version', true],
  ])('%s vs %s → %s', (spec, cmd, want) => {
    expect(matchBash(spec, cmd)).toBe(want);
  });
});

describe('matchPath (gitignore-style)', () => {
  const cwd = path.resolve('/proj');
  const ctx = { cwd, baseDir: cwd };
  it.each([
    ['.env', '.env', true],
    ['.env*', '.env.local', true],
    ['.env', 'config/.env', true],
    ['./secrets/**', 'secrets/a/b.txt', true],
    ['./secrets/**', 'other/secrets.txt', false],
    ['/build/**', 'build/x.js', true],
    ['*.pem', 'keys/server.pem', true],
    ['node_modules', 'node_modules/a/index.js', true],
    ['src/**/*.ts', 'src/a/b.ts', true],
    ['src/**/*.ts', 'src/a/b.js', false],
  ])('%s vs %s → %s', (spec, target, want) => {
    expect(matchPath(spec, target, ctx)).toBe(want);
  });

  it('handles // absolute and ~/ home', () => {
    const home = os.homedir();
    expect(matchPath('~/.ssh/**', path.join(home, '.ssh', 'id_rsa'), ctx)).toBe(true);
    const abs = path.resolve('/etc/passwd').replace(/\\/g, '/');
    expect(matchPath(`//${abs.replace(/^\//, '')}`, abs, ctx)).toBe(true);
    expect(matchPath(`//${abs.replace(/^\//, '')}`, path.resolve('/etc/other').split(path.sep).join('/'), ctx)).toBe(false);
  });
});

describe('mergeSettings / checkPermission', () => {
  const user = { key: 'global:settings.json', label: '전역', baseDir: '/u', data: { permissions: { allow: ['Bash', 'Read'], deny: ['Read(./.env)'], defaultMode: 'auto' }, model: 'opus' } };
  const proj = { key: 'project:.claude/settings.json', label: '프로젝트', baseDir: '/p', data: { permissions: { deny: ['Bash(git push:*)'], ask: ['Bash(rm -rf *)'] }, model: 'sonnet' } };
  const local = { key: 'project:.claude/settings.local.json', label: '개인', baseDir: '/p', data: { permissions: { allow: ['Bash(./gradlew:*)'] }, env: { A: '1' } } };
  const eff = mergeSettings([user, proj, local]);

  it('merges lists and lets later files override scalars', () => {
    expect(eff.rules.map((r) => `${r.kind}:${r.rule}`)).toEqual([
      'deny:Read(./.env)', 'deny:Bash(git push:*)', 'ask:Bash(rm -rf *)', 'allow:Bash', 'allow:Read', 'allow:Bash(./gradlew:*)',
    ]);
    const model = eff.values.find((v) => v.key === 'model')!;
    expect(model.value).toBe('sonnet');
    expect(model.sourceKey).toBe('project:.claude/settings.json');
    expect(model.overridden).toEqual([expect.objectContaining({ value: 'opus' })]);
    expect(eff.defaultMode).toBe('auto');
  });

  const ctx = { cwd: path.resolve('/p'), baseDirs: { 'global:settings.json': '/u', 'project:.claude/settings.json': '/p', 'project:.claude/settings.local.json': '/p' } };
  it.each([
    ['Bash(git push origin main)', 'deny', 'Bash(git push:*)'],
    ['Bash(rm -rf build)', 'ask', 'Bash(rm -rf *)'],
    ['Bash(./gradlew test)', 'allow', 'Bash'],
    ['Read(.env)', 'deny', 'Read(./.env)'],
    ['Read(src/a.ts)', 'allow', 'Read'],
    ['WebFetch(domain:example.com)', 'default', null],
  ])('%s → %s', (req, decision, rule) => {
    const r = checkPermission(eff, req, ctx);
    expect(r.decision).toBe(decision);
    expect(r.rule?.rule ?? null).toBe(rule);
  });

  it('parseRule', () => {
    expect(parseRule('Bash(npm run x:*)')).toEqual({ tool: 'Bash', spec: 'npm run x:*' });
    expect(parseRule('Read')).toEqual({ tool: 'Read', spec: null });
    expect(parseRule('mcp__github__create_issue')).toEqual({ tool: 'mcp__github__create_issue', spec: null });
    expect(parseRule('((bad')).toBeNull();
  });
});

describe('validate', () => {
  it('memory: flags missing package scripts and gradlew, not existing ones', () => {
    const root = tempDir('val');
    try {
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'vitest', 'build:web': 'vite build' } }));
      fs.mkdirSync(path.join(root, 'web'));
      fs.writeFileSync(path.join(root, 'web', 'package.json'), JSON.stringify({ scripts: { lint: 'eslint' } }));
      const text = ['# x', '- pnpm test', '- pnpm build:web', '- npm run lint', '- pnpm deploy', '- pnpm install', '- ./gradlew test'].join('\n');
      const issues = validateMemory(text, root);
      expect(issues.map((i) => i.line)).toEqual([5, 7]);
      expect(issues[0]!.message).toContain('deploy');
    } finally { rm(root); }
  });

  it('memory: warns when long', () => {
    const issues = validateMemory(Array.from({ length: 250 }, (_, i) => `- rule ${i}`).join('\n'), null);
    expect(issues.some((i) => i.message.includes('250줄'))).toBe(true);
    expect(estimateTokens('한글한글한')).toBeGreaterThan(estimateTokens('abcde'));
  });

  it('skill: description recommended', () => {
    expect(validateSkill('---\nname: s\n---\nsteps', 's')[0]!.message).toContain('description');
    expect(validateSkill('---\nname: s\ndescription: d\n---\nsteps', 's')).toEqual([]);
  });

  it('settings: JSON errors with line, bad permissions, missing hook script', () => {
    expect(validateSettings('{\n  "a": 1,\n}')[0]!.level).toBe('error');
    expect(validateSettings('[]')[0]!.message).toContain('객체');
    expect(validateSettings('{"permissions":{"allow":"Bash"}}')[0]!.message).toContain('permissions.allow');
    const missing = process.platform === 'win32' ? 'C:/definitely/missing.mjs' : '/definitely/missing.mjs';
    expect(validateSettings(JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `node "${missing}"` }] }] } }))[0]!.message).toContain('스크립트가 없습니다');
    expect(validateSettings('')).toEqual([]);
  });
});

describe('files', () => {
  it('classifyKey accepts harness paths and rejects everything else', () => {
    expect(classifyKey('project:CLAUDE.md')).toMatchObject({ kind: 'memory' });
    // custom subagents are not managed by the app
    expect(classifyKey('project:.claude/agents/api.md')).toBeNull();
    expect(classifyKey('global:agents/api.md')).toBeNull();
    expect(classifyKey('global:skills/report/SKILL.md')).toMatchObject({ kind: 'skill', name: 'report' });
    for (const bad of ['project:../x.md', 'project:src/index.ts', 'project:.claude/skills/../../x.md', 'global:/etc/passwd', 'project:C:/x', 'other:CLAUDE.md', 'CLAUDE.md', 'project:.claude/skills/a b/SKILL.md']) {
      expect(classifyKey(bad)).toBeNull();
    }
    expect(skillKey('global', 'x')).toBe('global:skills/x/SKILL.md');
  });

  it('lists project files with team/personal scope (git exclude → personal)', () => {
    const root = tempDir('files');
    try {
      execFileSync('git', ['init', '-q'], { cwd: root });
      fs.mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
      fs.mkdirSync(path.join(root, '.claude', 'commands'), { recursive: true });
      fs.mkdirSync(path.join(root, '.claude', 'skills', 'deploy'), { recursive: true });
      fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# x\n- a\n');
      fs.writeFileSync(path.join(root, '.claude', 'agents', 'api.md'), '---\nname: api\n---\n');
      fs.writeFileSync(path.join(root, '.claude', 'commands', 'shared.md'), 'x');
      fs.writeFileSync(path.join(root, '.claude', 'commands', 'mine.md'), 'x');
      fs.writeFileSync(path.join(root, '.claude', 'skills', 'deploy', 'SKILL.md'), 'x');
      fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\n.claude/commands/mine.md\n');
      const files = listProjectFiles(root);
      const by = (k: string) => files.find((f) => f.key === k)!;
      expect(by('project:CLAUDE.md')).toMatchObject({ exists: true, scope: 'team', lines: 2 });
      expect(by('project:CLAUDE.local.md')).toMatchObject({ exists: false, scope: 'personal' });
      expect(by('project:.claude/commands/shared.md').scope).toBe('team');
      expect(by('project:.claude/commands/mine.md').scope).toBe('personal');
      expect(files.some((f) => f.rel.startsWith('.claude/agents/'))).toBe(false);
      expect(by('project:.claude/skills/deploy/SKILL.md')).toMatchObject({ kind: 'skill', name: 'deploy' });
    } finally { rm(root); }
  });
});

describe('frontmatter & assist parsing', () => {
  it('parseFrontmatter', () => {
    expect(parseFrontmatter('---\nname: a\ntools: Read, Grep\n---\nbody\n')).toMatchObject({ data: { name: 'a', tools: 'Read, Grep' }, body: 'body\n', hasFrontmatter: true, error: null });
    expect(parseFrontmatter('plain')).toMatchObject({ hasFrontmatter: false, body: 'plain' });
    expect(parseFrontmatter('---\n- a\n---\nx').error).toBeTruthy();
  });

  it('parseAssistReply tolerates fences and rejects junk', () => {
    expect(parseAssistReply('```json\n{"reply":"ok","draft":"x"}\n```')).toEqual({ reply: 'ok', draft: 'x' });
    expect(parseAssistReply('{"reply":"no change","draft":null}')).toEqual({ reply: 'no change', draft: null });
    expect(parseAssistReply('sorry')).toBeNull();
    expect(parseAssistReply('{"reply": 1}')).toBeNull();
  });

  it('buildAssistPrompt includes file, draft, history and message', () => {
    const p = buildAssistPrompt({ kind: 'memory', fileLabel: 'project:CLAUDE.md', current: 'CUR', draft: 'DRAFT', history: [{ role: 'user', text: 'H1' }], message: 'MSG' });
    for (const s of ['CUR', 'DRAFT', 'USER: H1', 'MSG', 'Return ONLY a JSON object']) expect(p).toContain(s);
  });
});

describe('commands (.claude/commands/*.md)', () => {
  it('classifies command keys, including one namespace folder', () => {
    expect(classifyKey('project:.claude/commands/commit-msg.md')).toMatchObject({ kind: 'command', name: 'commit-msg' });
    expect(classifyKey('global:commands/review.md')).toMatchObject({ kind: 'command', name: 'review', layer: 'global' });
    expect(classifyKey('project:.claude/commands/frontend/build.md')).toMatchObject({ kind: 'command', name: 'build' });
    expect(classifyKey('project:.claude/commands/a/b/c.md')).toBeNull();
    expect(classifyKey('project:.claude/commands/x.txt')).toBeNull();
    expect(classifyKey('project:.claude/commands/../x.md')).toBeNull();
  });

  it('lists project and global commands', () => {
    const root = tempDir('cmd');
    try {
      fs.mkdirSync(path.join(root, '.claude', 'commands', 'ns'), { recursive: true });
      fs.writeFileSync(path.join(root, '.claude', 'commands', 'commit-msg.md'), 'Commit everything by feature.\n');
      fs.writeFileSync(path.join(root, '.claude', 'commands', 'ns', 'deploy.md'), '---\ndescription: deploy\n---\nDeploy $ARGUMENTS\n');
      fs.writeFileSync(path.join(root, '.claude', 'commands', 'notes.txt'), 'ignored');
      const cmds = listProjectFiles(root).filter((f) => f.kind === 'command');
      expect(cmds.map((c) => [c.rel, c.name]).sort()).toEqual([
        ['.claude/commands/commit-msg.md', 'commit-msg'],
        ['.claude/commands/ns/deploy.md', 'deploy'],
      ]);
      const cfg = tempDir('cmdcfg');
      fs.mkdirSync(path.join(cfg, 'commands'), { recursive: true });
      fs.writeFileSync(path.join(cfg, 'commands', 'weekly.md'), 'report\n');
      expect(listGlobalFiles(cfg).filter((f) => f.kind === 'command').map((f) => f.key)).toEqual(['global:commands/weekly.md']);
      rm(cfg);
    } finally { rm(root); }
  });

  it('validates: frontmatter optional, empty body warns, bad YAML errors', () => {
    expect(validateCommand('Just a prompt\n')).toEqual([]);
    expect(validateCommand('---\ndescription: x\n---\n')).toEqual([expect.objectContaining({ level: 'warn' })]);
    expect(validateCommand('---\ndescription: [x\n---\nbody\n')[0]?.level).toBe('error');
  });
});

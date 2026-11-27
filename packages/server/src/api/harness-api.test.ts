import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';

let dataDir = '';
let projDir = '';
let cfgDir = '';
let app: FastifyInstance;
let projectId = '';
let assist: typeof import('../core/harness/assist.js');

beforeAll(async () => {
  dataDir = tempDir('h-api');
  projDir = tempDir('h-proj');
  cfgDir = tempDir('h-cfg');
  process.env['AI_OFFICE_DATA_DIR'] = dataDir;
  process.env['CLAUDE_CONFIG_DIR'] = cfgDir;
  resetConfig();
  fs.writeFileSync(path.join(cfgDir, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash'] }, model: 'opus' }));
  fs.writeFileSync(path.join(projDir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
  fs.writeFileSync(path.join(projDir, 'CLAUDE.md'), '# proj\n\n## 규칙\n- pnpm test\n');
  const { buildApp } = await import('../app.js');
  app = await buildApp();
  assist = await import('../core/harness/assist.js');
  const r = await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: projDir, name: 'h' } });
  projectId = r.json().id;
});

afterAll(async () => {
  await app.close();
  (await import('../db/index.js')).closeDb();
  delete process.env['CLAUDE_CONFIG_DIR'];
  rm(dataDir); rm(projDir); rm(cfgDir);
});

const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });

describe('harness API', () => {
  it('lists project and global files', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/harness/files?projectId=${projectId}` });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.project.find((f: { key: string }) => f.key === 'project:CLAUDE.md')).toMatchObject({ exists: true, lines: 4, issues: [] });
    expect(j.global.find((f: { key: string }) => f.key === 'global:settings.json')).toMatchObject({ exists: true, scope: 'global' });
    expect(path.resolve(j.configDir)).toBe(path.resolve(cfgDir));
    expect((await app.inject({ method: 'GET', url: '/api/harness/files?projectId=missing' })).statusCode).toBe(404);
  });

  it('reads a file with hash and validation; rejects non-harness keys', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/harness/file?projectId=${projectId}&key=${encodeURIComponent('project:CLAUDE.md')}` });
    expect(r.json()).toMatchObject({ exists: true, kind: 'memory', scope: 'team', text: '# proj\n\n## 규칙\n- pnpm test\n' });
    for (const k of ['project:../secret.md', 'project:src/x.ts']) {
      expect((await app.inject({ method: 'GET', url: `/api/harness/file?projectId=${projectId}&key=${encodeURIComponent(k)}` })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: 'GET', url: `/api/harness/file?projectId=${projectId}` })).statusCode).toBe(400);
  });

  it('validates draft text', async () => {
    const r = await post('/api/harness/validate', { projectId, key: 'project:CLAUDE.md', text: '- pnpm deploy\n' });
    expect(r.json().issues[0]).toMatchObject({ level: 'warn', line: 1 });
  });

  let changeId = 0;
  it('writes with hash check, backup and history; refuses stale writes', async () => {
    const cur = (await app.inject({ method: 'GET', url: `/api/harness/file?projectId=${projectId}&key=project:CLAUDE.md` })).json();
    const next = cur.text + '- 패키지 매니저는 pnpm만 사용한다\n';
    const w = await post('/api/harness/write', { projectId, key: 'project:CLAUDE.md', text: next, expectedHash: cur.hash, reason: '규칙 추가' });
    expect(w.statusCode, w.body).toBe(201);
    changeId = w.json().id;
    expect(fs.readFileSync(path.join(projDir, 'CLAUDE.md'), 'utf-8')).toBe(next);
    expect(fs.existsSync(path.join(dataDir, 'backups', String(changeId), 'before'))).toBe(true);

    // stale hash → 409 with current content, file untouched
    const stale = await post('/api/harness/write', { projectId, key: 'project:CLAUDE.md', text: 'x', expectedHash: cur.hash, reason: 'r' });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().currentText).toBe(next);
    expect(fs.readFileSync(path.join(projDir, 'CLAUDE.md'), 'utf-8')).toBe(next);

    // no-op write
    const now = (await app.inject({ method: 'GET', url: `/api/harness/file?projectId=${projectId}&key=project:CLAUDE.md` })).json();
    expect((await post('/api/harness/write', { projectId, key: 'project:CLAUDE.md', text: next, expectedHash: now.hash, reason: 'r' })).statusCode).toBe(400);
    // body validation
    expect((await post('/api/harness/write', { projectId, key: 'project:CLAUDE.md', text: 'x', expectedHash: now.hash, reason: '' })).statusCode).toBe(400);
  });

  it('history lists the change and shows before/after', async () => {
    const list = (await app.inject({ method: 'GET', url: `/api/harness/changes?projectId=${projectId}` })).json();
    expect(list[0]).toMatchObject({ id: changeId, key: 'project:CLAUDE.md', reason: '규칙 추가', source: 'manual' });
    const d = (await app.inject({ method: 'GET', url: `/api/harness/changes/${changeId}` })).json();
    expect(d.before).toBe('# proj\n\n## 규칙\n- pnpm test\n');
    expect(d.after).toContain('pnpm만');
    expect((await app.inject({ method: 'GET', url: '/api/harness/changes/99999' })).statusCode).toBe(404);
  });

  it('reverts a change as a new change', async () => {
    const cur = (await app.inject({ method: 'GET', url: `/api/harness/file?projectId=${projectId}&key=project:CLAUDE.md` })).json();
    const r = await post(`/api/harness/changes/${changeId}/revert`, { projectId, expectedHash: cur.hash });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ source: 'revert', reason: `#${changeId} 되돌리기` });
    expect(fs.readFileSync(path.join(projDir, 'CLAUDE.md'), 'utf-8')).toBe('# proj\n\n## 규칙\n- pnpm test\n');
  });

  it('creates, moves (with collision check) and deletes commands; agent files are not harness files', async () => {
    const key = 'project:.claude/commands/api.md';
    const text = 'api 변경을 검토한다\n';
    const empty = 'e3b0c44298fc1c149afbf4c8996fb924'; // sha256('') first 32 hex
    expect((await post('/api/harness/write', { projectId, key: 'project:.claude/agents/api.md', text, expectedHash: empty, reason: 'x' })).statusCode).toBe(400);
    expect((await post('/api/harness/write', { projectId, key, text, expectedHash: empty, reason: '새 명령' })).statusCode).toBe(201);
    // personal mode project: not a git repo here, so no exclude, but file exists
    expect(fs.existsSync(path.join(projDir, '.claude', 'commands', 'api.md'))).toBe(true);

    // move to global
    const mv = await post('/api/harness/move', { projectId, key, toKey: 'global:commands/api.md', reason: '전역으로' });
    expect(mv.statusCode, mv.body).toBe(201);
    expect(fs.existsSync(path.join(cfgDir, 'commands', 'api.md'))).toBe(true);
    expect(fs.existsSync(path.join(projDir, '.claude', 'commands', 'api.md'))).toBe(false);

    // copy back, then a second copy collides
    expect((await post('/api/harness/move', { projectId, key: 'global:commands/api.md', toKey: key, keepSource: true, reason: '복사' })).statusCode).toBe(201);
    const clash = await post('/api/harness/move', { projectId, key: 'global:commands/api.md', toKey: key, keepSource: true, reason: '복사' });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().targetText).toBe(text);

    // delete
    const cur = (await app.inject({ method: 'GET', url: `/api/harness/file?projectId=${projectId}&key=${encodeURIComponent(key)}` })).json();
    expect((await post('/api/harness/write', { projectId, key, text: null, expectedHash: cur.hash, reason: '삭제' })).statusCode).toBe(201);
    expect(fs.existsSync(path.join(projDir, '.claude', 'commands', 'api.md'))).toBe(false);
  });

  it('rejects invalid JSON for settings files', async () => {
    const empty = 'e3b0c44298fc1c149afbf4c8996fb924';
    const r = await post('/api/harness/write', { projectId, key: 'project:.claude/settings.json', text: '{bad', expectedHash: empty, reason: 'r' });
    expect(r.statusCode).toBe(422);
  });

  it('rule preview + write + effective + check', async () => {
    const key = 'project:.claude/settings.local.json';
    const pv = (await post('/api/harness/rule-preview', { projectId, key, action: 'add', kind: 'deny', rule: 'Bash(git push:*)' })).json();
    expect(JSON.parse(pv.after).permissions.deny).toEqual(['Bash(git push:*)']);
    expect((await post('/api/harness/write', { projectId, key, text: pv.after, expectedHash: pv.hash, reason: '규칙 추가' })).statusCode).toBe(201);
    expect((await post('/api/harness/rule-preview', { projectId, key, action: 'add', kind: 'deny', rule: 'Bash(git push:*)' })).statusCode).toBe(400);
    expect((await post('/api/harness/rule-preview', { projectId, key, action: 'remove', kind: 'allow', rule: 'nope' })).statusCode).toBe(404);

    const eff = (await app.inject({ method: 'GET', url: `/api/harness/effective?projectId=${projectId}` })).json();
    expect(eff.rules[0]).toMatchObject({ kind: 'deny', rule: 'Bash(git push:*)', sourceKey: key });
    expect(eff.values.find((v: { key: string }) => v.key === 'model')).toMatchObject({ value: 'opus', sourceKey: 'global:settings.json' });

    const c = (await post('/api/harness/check', { projectId, request: 'Bash(git push origin main)' })).json();
    expect(c.decision).toBe('deny');
    expect((await post('/api/harness/check', { projectId, request: 'Bash(ls)' })).json().decision).toBe('allow');

    const rm2 = (await post('/api/harness/rule-preview', { projectId, key, action: 'remove', kind: 'deny', rule: 'Bash(git push:*)' })).json();
    expect(rm2.after).toBe('');
  });

  it('assist: conversation edits only a draft (fake model)', async () => {
    let seenPrompt = '';
    assist.setAssistRunner(async (prompt) => {
      seenPrompt = prompt;
      return '```json\n{"reply":"규칙을 추가했어요","draft":"# proj\\n- 새 규칙\\n"}\n```';
    });
    const threadKey = `edit:${projectId}:project:CLAUDE.md`;
    const before = fs.readFileSync(path.join(projDir, 'CLAUDE.md'), 'utf-8');
    const r = await post('/api/harness/assist', { projectId, threadKey, key: 'project:CLAUDE.md', draft: before, message: '규칙 하나 추가해줘' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ reply: '규칙을 추가했어요', draft: '# proj\n- 새 규칙\n', draftVersion: 1 });
    expect(seenPrompt).toContain('규칙 하나 추가해줘');
    expect(fs.readFileSync(path.join(projDir, 'CLAUDE.md'), 'utf-8')).toBe(before);

    // unparseable reply keeps the draft
    assist.setAssistRunner(async () => 'I cannot do that');
    const bad = (await post('/api/harness/assist', { projectId, threadKey, key: 'project:CLAUDE.md', draft: '# proj\n- 새 규칙\n', message: '다시' })).json();
    expect(bad.draft).toBeNull();
    expect(bad.reply).toContain('응답 형식');

    // model failure
    assist.setAssistRunner(async () => { throw new Error('boom'); });
    expect((await post('/api/harness/assist', { projectId, threadKey, key: 'project:CLAUDE.md', draft: 'x', message: '또' })).json().reply).toContain('boom');

    const msgs = (await app.inject({ method: 'GET', url: `/api/harness/assist?threadKey=${encodeURIComponent(threadKey)}` })).json();
    expect(msgs.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
    expect((await app.inject({ method: 'DELETE', url: `/api/harness/assist?threadKey=${encodeURIComponent(threadKey)}` })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/harness/assist?threadKey=${encodeURIComponent(threadKey)}` })).json()).toEqual([]);
    expect((await post('/api/harness/assist', { projectId, threadKey, key: 'project:x.ts', draft: '', message: 'a' })).statusCode).toBe(400);
    expect((await post('/api/harness/assist', { projectId, threadKey, key: 'project:CLAUDE.md', draft: '', message: '  ' })).statusCode).toBe(400);
    assist.setAssistRunner(null);
  });

  it('assist: user-given folders are validated and passed to the model as read-only', async () => {
    let seen: { prompt: string; readDirs?: string[] } | null = null;
    assist.setAssistRunner(async (prompt, opts) => { seen = { prompt, readDirs: opts.readDirs }; return '{"reply":"ok","draft":null}'; });
    const threadKey = 'test:read-dirs';
    const base = { projectId, threadKey, key: 'project:CLAUDE.md', draft: '# x\n', message: '하위 CLAUDE.md 합쳐줘' };

    expect((await post('/api/harness/assist', { ...base, readDirs: ['relative/dir'] })).statusCode).toBe(400);
    expect((await post('/api/harness/assist', { ...base, readDirs: [path.join(projDir, 'nope')] })).json().error).toContain('폴더가 없습니다');
    expect((await post('/api/harness/assist', { ...base, readDirs: [path.join(projDir, 'CLAUDE.md')] })).statusCode).toBe(400); // a file, not a folder
    expect(seen).toBeNull();

    expect((await post('/api/harness/assist', { ...base, readDirs: [projDir, projDir + path.sep] })).statusCode).toBe(200);
    // long real path (no Windows 8.3 short names), de-duplicated
    expect(seen!.readDirs).toEqual([fs.realpathSync.native(projDir)]);
    expect(seen!.prompt).toContain('You may READ files with Read, Glob and Grep, but only under these folders');
    expect(seen!.prompt).toContain(fs.realpathSync.native(projDir));

    seen = null;
    await post('/api/harness/assist', base);
    expect(seen!.readDirs).toEqual([]);
    expect(seen!.prompt).toContain('You cannot use tools');
    assist.setAssistRunner(null);
  });
});

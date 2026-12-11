import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../../config.js';
import { tempDir, rm } from '../../test-utils.js';
import { classifyKey, findSubMemory } from './files.js';
import { findImports } from './map.js';
import { commandNameOf } from '../../claude/transcript-reader.js';

const SID = '22222222-2222-4333-8444-555555555555';

describe('harness map helpers', () => {
  it('sub-folder CLAUDE.md keys: allowed below the root, never in dependency or hidden folders', () => {
    expect(classifyKey('project:web-api/CLAUDE.md')).toMatchObject({ kind: 'memory', layer: 'project' });
    expect(classifyKey('project:apps/web/src/CLAUDE.md')).toMatchObject({ kind: 'memory' });
    expect(classifyKey('project:a/b/c/d/CLAUDE.md')).toBeNull();
    expect(classifyKey('project:node_modules/x/CLAUDE.md')).toBeNull();
    expect(classifyKey('project:.git/CLAUDE.md')).toBeNull();
    expect(classifyKey('project:../x/CLAUDE.md')).toBeNull();
    expect(classifyKey('global:sub/CLAUDE.md')).toBeNull();
  });

  it('findImports: @paths outside code, not mentions', () => {
    const text = ['See @docs/rules.md and @~/.claude/shared.md.', '`@ignored/in-code.md`', '```', '@docs/in-fence.md', '```', 'ping @someone', 'email a@b.com', '@./local.md'].join('\n');
    expect(findImports(text)).toEqual(['docs/rules.md', '~/.claude/shared.md', './local.md']);
  });

  it('commandNameOf reads a typed slash command', () => {
    expect(commandNameOf({ message: { content: '<command-message>deploy</command-message>\n<command-name>/deploy</command-name>' } })).toBe('deploy');
    expect(commandNameOf({ message: { content: [{ type: 'text', text: '<command-name>/x:y</command-name>' }] } })).toBe('x:y');
    expect(commandNameOf({ message: { content: 'hello' } })).toBeNull();
  });
});

describe('harness map, ask-terminal and account compare API', () => {
  let dataDir = ''; let cfg = ''; let root = ''; let acctDir = '';
  let app: FastifyInstance;
  let projectId = '';

  beforeAll(async () => {
    dataDir = tempDir('map-data'); cfg = tempDir('map-cfg'); root = tempDir('map-root'); acctDir = tempDir('map-acct');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    process.env['CLAUDE_CONFIG_DIR'] = cfg;
    resetConfig();
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# shop\n\n규칙은 @docs/rules.md 참고. 없는 파일 @docs/missing.md\n');
    fs.mkdirSync(path.join(root, 'docs'));
    fs.writeFileSync(path.join(root, 'docs', 'rules.md'), '- 규칙 하나\n- 규칙 둘\n');
    for (const d of ['web-api', 'node_modules/pkg', 'apps/web']) {
      fs.mkdirSync(path.join(root, d), { recursive: true });
      fs.writeFileSync(path.join(root, d, 'CLAUDE.md'), `# ${d}\n- 이 폴더 규칙\n`);
    }
    fs.mkdirSync(path.join(root, '.claude', 'skills', 'deploy'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'skills', 'deploy', 'SKILL.md'), '---\nname: deploy\ndescription: 배포 절차\n---\n본문\n');
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node check.mjs' }] }] }, enabledPlugins: { 'superpowers@market': true, 'off@market': false } }));
    fs.writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { db: { command: 'x' } } }));
    fs.mkdirSync(path.join(cfg, 'commands'), { recursive: true });
    fs.writeFileSync(path.join(cfg, 'commands', 'commit-msg.md'), '커밋 메시지를 만든다\n');
    fs.writeFileSync(path.join(cfg, 'CLAUDE.md'), '# 전역\n- 한국어로 답한다\n');
    fs.writeFileSync(path.join(acctDir, 'CLAUDE.md'), '# 전역 (다른 계정)\n');

    const { buildApp } = await import('../../app.js');
    app = await buildApp();
    projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: root, name: 'shop' } })).json().id;
    // a session where the user typed /commit-msg twice
    const { transcriptDir } = await import('../../claude/transcript.js');
    const d = transcriptDir(cfg, root);
    fs.mkdirSync(d, { recursive: true });
    const now = new Date().toISOString();
    const line = (content: string) => JSON.stringify({ type: 'user', sessionId: SID, timestamp: now, message: { role: 'user', content } });
    fs.writeFileSync(path.join(d, `${SID}.jsonl`), [line('<command-name>/commit-msg</command-name>'), line('hello'), line('<command-name>/commit-msg</command-name>')].join('\n') + '\n');
  });
  afterAll(async () => {
    await app.close();
    (await import('../../db/index.js')).closeDb();
    delete process.env['CLAUDE_CONFIG_DIR'];
    rm(dataDir); rm(cfg); rm(root); rm(acctDir);
  });

  it('lists sub-folder CLAUDE.md as harness files (not node_modules)', () => {
    expect(findSubMemory(root)).toEqual(['apps/web/CLAUDE.md', 'web-api/CLAUDE.md']);
  });

  it('map: memory in load order with imports, skills with usage, hooks, plugins, MCP', async () => {
    const m = (await app.inject({ method: 'GET', url: `/api/harness/map?projectId=${projectId}` })).json();
    const mem = m.items.filter((i: { group: string }) => i.group === 'memory');
    expect(mem.map((i: { id: string }) => i.id)).toEqual([
      'global:CLAUDE.md', 'project:CLAUDE.md', 'project:CLAUDE.md#docs/rules.md', 'project:CLAUDE.md#docs/missing.md', 'project:apps/web/CLAUDE.md', 'project:web-api/CLAUDE.md',
    ]);
    expect(mem[2]).toMatchObject({ load: 'always', exists: true, parent: 'project:CLAUDE.md' });
    expect(mem[3]).toMatchObject({ exists: false, note: '가져올 파일이 없습니다' });
    expect(mem[5]).toMatchObject({ load: 'folder', source: 'team' });
    const skills = m.items.filter((i: { group: string }) => i.group === 'skill');
    expect(skills.find((s: { label: string }) => s.label === '/commit-msg')).toMatchObject({ source: 'global', usage: { count: 2 } });
    expect(skills.find((s: { label: string }) => s.label === '/deploy')).toMatchObject({ source: 'team', usage: { count: 0 } });
    expect(m.items.find((i: { group: string }) => i.group === 'hook')).toMatchObject({ label: 'PreToolUse (Bash)', detail: 'node check.mjs', source: 'team' });
    expect(m.items.filter((i: { group: string }) => i.group === 'plugin').map((i: { label: string }) => i.label)).toEqual(['superpowers']);
    expect(m.items.filter((i: { group: string }) => i.group === 'mcp').map((i: { label: string }) => i.label)).toEqual(['db']);
    expect(m.totals.alwaysTokens).toBeGreaterThan(0);
    expect(m.totals.folderTokens).toBeGreaterThan(0);
    expect(m.totals.sessions).toBe(1);
  });

  it('map marks files changed after the app last wrote them', async () => {
    const f = (await app.inject({ method: 'GET', url: `/api/harness/file?projectId=${projectId}&key=project:web-api/CLAUDE.md` })).json();
    const w = await app.inject({ method: 'POST', url: '/api/harness/write', payload: { projectId, key: 'project:web-api/CLAUDE.md', text: f.text + '- 앱에서 추가\n', expectedHash: f.hash, reason: 't' } });
    expect(w.statusCode).toBe(201);
    const item = async () => (await app.inject({ method: 'GET', url: `/api/harness/map?projectId=${projectId}` })).json().items.find((i: { id: string }) => i.id === 'project:web-api/CLAUDE.md');
    expect((await item()).changedOutsideApp).toBe(false);
    fs.appendFileSync(path.join(root, 'web-api', 'CLAUDE.md'), '- 터미널에서 추가\n');
    expect((await item()).changedOutsideApp).toBe(true);
  });

  it('ask-terminal writes a request file (long or with files) or passes a short request as is', async () => {
    const post = (payload: object) => app.inject({ method: 'POST', url: '/api/harness/ask-terminal', payload });
    const short = (await post({ projectId, request: 'pnpm만 쓰라는 규칙 추가해줘', open: false })).json();
    expect(short).toMatchObject({ file: null, prompt: 'pnpm만 쓰라는 규칙 추가해줘', terminal: null });
    const r = (await post({ projectId, request: '규칙 정리해줘', keys: ['project:CLAUDE.md', 'global:CLAUDE.md'], open: false })).json();
    expect(r.file).toBe('.aioffice/harness/ask-1.md');
    expect(r.prompt).toContain('.aioffice/harness/ask-1.md');
    const text = fs.readFileSync(path.join(root, '.aioffice', 'harness', 'ask-1.md'), 'utf-8');
    expect(text).toContain('## 요청\n규칙 정리해줘');
    expect(text).toContain('- CLAUDE.md');
    expect(text).toContain(`${cfg.replace(/\\/g, '/')}/CLAUDE.md`);
    expect((await post({ projectId, request: '두 번째\n여러 줄', open: false })).json().file).toBe('.aioffice/harness/ask-2.md');
    expect((await post({ projectId, request: 'x', keys: ['project:src/app.ts'], open: false })).statusCode).toBe(400);
    expect((await post({ projectId, request: '   ', open: false })).statusCode).toBe(400);
    expect((await post({ projectId: 'nope', request: 'x', open: false })).statusCode).toBe(404);
  });

  it('accounts-compare groups config dirs and shows differing global files', async () => {
    const { createAccount } = await import('../account-service.js');
    createAccount({ name: '회사 계정', authType: 'login', configDir: acctDir });
    const r = (await app.inject({ method: 'GET', url: '/api/harness/accounts-compare' })).json();
    expect(r.dirs).toHaveLength(2);
    expect(r.dirs[0]).toMatchObject({ isDefault: true, accounts: [{ id: null }] });
    expect(r.dirs[1].accounts[0].name).toBe('회사 계정');
    expect(r.differs).toEqual(['CLAUDE.md']);
    expect(r.dirs[1].files['settings.json'].exists).toBe(false);
  });
});

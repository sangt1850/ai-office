import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { parseTranscript, statsFor } from './transcript-reader.js';
import { FIXTURES, tempDir, rm } from '../test-utils.js';
import { resetConfig } from '../config.js';

const SAMPLE = path.join(FIXTURES, 'transcripts', 'sample.jsonl');
const SID = '11111111-2222-4333-8444-555555555555';

describe('parseTranscript (synthetic sample of 2.1.332 shapes)', () => {
  it('computes stats', async () => {
    const { stats } = await parseTranscript(SAMPLE);
    expect(stats).toMatchObject({
      sessionId: 'sample',
      firstPrompt: '회원 탈퇴 기능 추가해줘',
      turns: 2,
      toolCalls: 6,
      toolErrors: 2,
      denials: 1,
      compactions: 1,
      apiErrors: 1,
      gateBlocks: 1,
      subagentCalls: 1,
      models: ['claude-sonnet-4-6'],
      startedAt: '2026-11-26T01:00:00.000Z',
      endedAt: '2026-11-26T01:00:32.000Z',
      durationMs: 32000,
    });
    // msg_1 counted once with its last usage (20 output), 7 unique message ids
    expect(stats.tokens).toEqual({ input: 55, cacheRead: 7000, cacheWrite: 700, output: 55, total: 7810 });
    expect(stats.tools).toEqual({ Read: 2, Bash: 2, Agent: 1, Skill: 1 });
    expect(stats.filesRead).toEqual([{ path: 'C:/work/shop/api/Member.java', count: 2 }]);
    expect(stats.agentsUsed).toEqual({ web: { count: 1, last: '2026-11-26T01:00:13.000Z' } });
    expect(stats.skillsUsed).toEqual({ 'commit-msg': { count: 1, last: '2026-11-26T01:00:21.000Z' } });
    expect(stats.unknownTypes).toEqual({ 'brand-new-type': 1, '(invalid json)': 1 });
  });

  it('builds a timeline with tool durations, errors and denials', async () => {
    const { timeline } = await parseTranscript(SAMPLE);
    expect(timeline.map((i) => i.kind)).toEqual(['prompt', 'text', 'tool', 'tool', 'tool', 'tool', 'tool', 'tool', 'gate', 'compact', 'turn_end', 'prompt', 'api_error']);
    const bash = timeline.find((i) => i.toolUseId === 'tu_bash')!;
    expect(bash).toMatchObject({ isError: true, denial: null, durationMs: 2000, text: 'Bash npm install', result: 'npm ERR! use pnpm' });
    expect(timeline.find((i) => i.toolUseId === 'tu_push')).toMatchObject({ isError: true, denial: 'permission-rule' });
    expect(timeline.find((i) => i.toolUseId === 'tu_agent')).toMatchObject({ subagent: true, durationMs: 7000, result: '버튼 추가 완료' });
    expect(timeline[11]!.text).toBe('그거 말고 pnpm 써');
  });

  it('keeps full detail for one tool call', async () => {
    const { tools } = await parseTranscript(SAMPLE, { timelineLimit: 0, keepDetail: 'tu_bash' });
    expect([...tools.keys()]).toEqual(['tu_bash']);
    expect(tools.get('tu_bash')).toMatchObject({ name: 'Bash', input: { command: 'npm install', description: 'install' }, result: 'npm ERR! use pnpm', isError: true });
  });

  it('statsFor caches by size/mtime', async () => {
    const a = await statsFor(SAMPLE);
    const b = await statsFor(SAMPLE);
    expect(b).toBe(a);
  });
});

describe('runs API', () => {
  let dataDir = '';
  let cfg = '';
  let root = '';
  let app: FastifyInstance;
  let projectId = '';
  beforeAll(async () => {
    dataDir = tempDir('runs');
    cfg = tempDir('runs-cfg');
    root = tempDir('runs-proj');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    process.env['CLAUDE_CONFIG_DIR'] = cfg;
    resetConfig();
    const { buildApp } = await import('../app.js');
    app = await buildApp();
    projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: root, name: 'runs' } })).json().id;
    const { transcriptDir } = await import('./transcript.js');
    const d = transcriptDir(cfg, (await app.inject({ method: 'GET', url: `/api/projects/${projectId}` })).json().rootPath);
    fs.mkdirSync(path.join(d, SID, 'subagents'), { recursive: true });
    fs.copyFileSync(SAMPLE, path.join(d, `${SID}.jsonl`));
    // copyFile keeps the fixture's mtime on Windows; the weekly totals need a recent file.
    const now = new Date();
    fs.utimesSync(path.join(d, `${SID}.jsonl`), now, now);
    fs.writeFileSync(path.join(d, SID, 'subagents', 'agent-a1.jsonl'), '');
    fs.writeFileSync(path.join(d, SID, 'subagents', 'agent-acompact-x.jsonl'), '');
  });
  afterAll(async () => {
    await app.close();
    (await import('../db/index.js')).closeDb();
    delete process.env['CLAUDE_CONFIG_DIR'];
    rm(dataDir); rm(cfg); rm(root);
  });

  it('overview with weekly totals', async () => {
    const r = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/runs` })).json();
    expect(r.sessions).toHaveLength(1);
    expect(r.sessions[0]).toMatchObject({ sessionId: SID, subagentFiles: 1, openIn: null, toolErrors: 2 });
    expect(r.week).toMatchObject({ sessions: 1, tokens: 7810, toolCalls: 6, toolErrors: 2, denials: 1, compactions: 1, permissionPrompts: 0 });
    expect(r.week.errorRate).toBeCloseTo(2 / 6);
  });

  it('detail, tool detail, usage and errors', async () => {
    const d = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/runs/${SID}` })).json();
    expect(d.timeline).toHaveLength(13);
    const t = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/runs/${SID}/tool/tu_agent` })).json();
    expect(t).toMatchObject({ name: 'Agent', isError: false, result: '버튼 추가 완료' });
    expect(t.input).toContain('"subagent_type": "web"');
    const u = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/usage` })).json();
    expect(u.agents.web.count).toBe(1);
    expect(u.skills['commit-msg'].count).toBe(1);
    expect(u.denials7d).toBe(1);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectId}/runs/latest` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectId}/runs/99999999-2222-4333-8444-555555555555` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectId}/runs/${SID}/tool/nope` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/projects/missing/runs' })).statusCode).toBe(404);
  });
});

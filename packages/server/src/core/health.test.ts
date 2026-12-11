import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm, FIXTURES } from '../test-utils.js';
import { ruleKey } from './health.js';

const SID = '11111111-2222-4333-8444-555555555555';

describe('ruleKey', () => {
  it('normalizes bullet rules, skips placeholders and short lines', () => {
    expect(ruleKey('- 패키지 매니저는  pnpm만 사용한다')).toBe('패키지 매니저는 pnpm만 사용한다');
    expect(ruleKey('* Use PNPM only please')).toBe('use pnpm only please');
    expect(ruleKey('- (규칙을 적어 주세요)')).toBeNull();
    expect(ruleKey('- ab')).toBeNull();
    expect(ruleKey('## 규칙')).toBeNull();
  });
});

describe('health & library API', () => {
  let dataDir = ''; let cfg = ''; let a = ''; let b = '';
  let app: FastifyInstance;
  let pa = ''; let pb = '';
  let assist: typeof import('./harness/assist.js');
  const old = new Date(Date.now() - 40 * 86400_000);

  beforeAll(async () => {
    dataDir = tempDir('hl6'); cfg = tempDir('hl6-cfg'); a = tempDir('hl6-a'); b = tempDir('hl6-b');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    process.env['CLAUDE_CONFIG_DIR'] = cfg;
    resetConfig();
    fs.writeFileSync(path.join(a, 'CLAUDE.md'), ['# a', '## 규칙', '- 패키지 매니저는 pnpm만 사용한다', ...Array.from({ length: 230 }, (_, i) => `- rule ${i} 내용`)].join('\n') + '\n');
    fs.writeFileSync(path.join(b, 'CLAUDE.md'), '# b\n## 규칙\n- 패키지 매니저는 pnpm만 사용한다\n');
    for (const n of ['reviewer', 'commit-msg']) {
      fs.mkdirSync(path.join(a, '.claude', 'skills', n), { recursive: true });
      fs.writeFileSync(path.join(a, '.claude', 'skills', n, 'SKILL.md'), `---\nname: ${n}\ndescription: ${n}\n---\nx\n`);
      fs.utimesSync(path.join(a, '.claude', 'skills', n, 'SKILL.md'), old, old);
    }
    const { buildApp } = await import('../app.js');
    app = await buildApp();
    assist = await import('./harness/assist.js');
    pa = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: a, name: 'alpha' } })).json().id;
    pb = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: b, name: 'beta' } })).json().id;
    // a session that used the "commit-msg" skill → reviewer is unused
    const { transcriptDir } = await import('../claude/transcript.js');
    const d = transcriptDir(cfg, (await app.inject({ method: 'GET', url: `/api/projects/${pa}` })).json().rootPath);
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(path.join(FIXTURES, 'transcripts', 'sample.jsonl'), path.join(d, `${SID}.jsonl`));
    // an installed library hook that never fired
    const pv = (await app.inject({ method: 'POST', url: `/api/projects/${pa}/hook-library/guard-secrets/preview`, payload: { enabled: true } })).json();
    fs.mkdirSync(path.join(a, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(a, '.claude', 'settings.local.json'), pv.after);
  });
  afterAll(async () => {
    assist.setAssistRunner(null);
    await app.close();
    (await import('../db/index.js')).closeDb();
    delete process.env['CLAUDE_CONFIG_DIR'];
    rm(dataDir); rm(cfg); rm(a); rm(b);
  });

  const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });

  it('reports bloat, unused skill, quiet hook and promotion candidates', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/health/report' })).json() as Array<{ type: string; projectName: string; message: string; fingerprint: string; promote?: { projects: unknown[] } }>;
    const types = r.map((f) => `${f.type}:${f.projectName}`).sort();
    expect(types).toEqual(['bloat:alpha', 'promote:전역', 'quiet-hook:alpha', 'unused-skill:alpha']);
    expect(r.find((f) => f.type === 'unused-skill')!.message).toContain('reviewer');
    expect(r.find((f) => f.type === 'promote')!.promote!.projects).toHaveLength(2);
    expect(r.find((f) => f.type === 'quiet-hook')!.message).toContain('비밀 파일 보호');
  });

  it('ignore hides a finding for good', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/health/report' })).json() as Array<{ type: string; fingerprint: string }>;
    const q = r.find((f) => f.type === 'quiet-hook')!;
    expect((await post('/api/health/ignore', { fingerprint: q.fingerprint })).json()).toEqual({ ok: true });
    const r2 = (await app.inject({ method: 'GET', url: '/api/health/report' })).json() as Array<{ type: string }>;
    expect(r2.some((f) => f.type === 'quiet-hook')).toBe(false);
    expect((await post('/api/health/ignore', {})).statusCode).toBe(400);
  });

  it('propose turns findings into delete/edit proposals', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/health/report' })).json() as Array<{ type: string; fingerprint: string }>;
    const unused = (await post('/api/health/propose', { fingerprint: r.find((f) => f.type === 'unused-skill')!.fingerprint })).json();
    expect(unused).toMatchObject({ signal: 'health', action: 'delete', targetKey: 'project:.claude/skills/reviewer/SKILL.md', status: 'open' });
    const d = (await app.inject({ method: 'GET', url: `/api/ratchet/${unused.id}` })).json();
    expect(d.draft).toMatchObject({ deleteFile: true, after: '' });
    expect(d.draft.before).toContain('name: reviewer');
    const bloat = (await post('/api/health/propose', { fingerprint: r.find((f) => f.type === 'bloat')!.fingerprint })).json();
    expect(bloat).toMatchObject({ action: 'edit', targetKey: 'project:CLAUDE.md' });
    const bd = (await app.inject({ method: 'GET', url: `/api/ratchet/${bloat.id}` })).json();
    expect(bd.draft.after).toBe(bd.draft.before);
    // same finding again → same candidate
    expect((await post('/api/health/propose', { fingerprint: r.find((f) => f.type === 'bloat')!.fingerprint })).json().id).toBe(bloat.id);
    // promote is not proposable
    expect((await post('/api/health/propose', { fingerprint: r.find((f) => f.type === 'promote')!.fingerprint })).statusCode).toBe(400);
    expect((await post('/api/health/propose', { fingerprint: 'nope' })).statusCode).toBe(404);
  });

  it('conflicts come from the model and can be proposed', async () => {
    assist.setAssistRunner(async () => '{"conflicts":[{"a":"테스트는 항상 실행","b":"테스트는 요청 시만","why":"시점 충돌"}]}');
    const c = (await post('/api/health/conflicts', { projectId: pb })).json();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ type: 'conflict', projectName: 'beta', note: '시점 충돌', targetKey: 'project:CLAUDE.md' });
    const report = (await app.inject({ method: 'GET', url: '/api/health/report' })).json() as Array<{ type: string }>;
    expect(report.some((f) => f.type === 'conflict')).toBe(true);
    expect((await post('/api/health/propose', { fingerprint: c[0].fingerprint })).json()).toMatchObject({ action: 'edit', title: '서로 충돌하는 규칙 정리' });
    assist.setAssistRunner(async () => 'garbage');
    expect((await post('/api/health/conflicts', { projectId: pb })).statusCode).toBe(502);
  });
});

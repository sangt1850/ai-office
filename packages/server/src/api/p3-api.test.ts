import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';

let dataDir = '';
let root = '';
let app: FastifyInstance;
let projectId = '';

beforeAll(async () => {
  dataDir = tempDir('p3');
  root = tempDir('p3proj');
  process.env['AI_OFFICE_DATA_DIR'] = dataDir;
  resetConfig();
  for (const [dir, deps] of [['api', { fastify: '1' }], ['web', { vue: '3' }]] as const) {
    fs.mkdirSync(path.join(root, dir));
    fs.writeFileSync(path.join(root, dir, 'package.json'), JSON.stringify({ name: dir, scripts: { test: 'vitest', lint: 'eslint .' }, dependencies: deps }));
  }
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages:\n  - api\n  - web\n');
  fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
  const { buildApp } = await import('../app.js');
  app = await buildApp();
  projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: root, name: 'shop', harnessMode: 'team' } })).json().id;
});

afterAll(async () => {
  await app.close();
  (await import('../db/index.js')).closeDb();
  rm(dataDir); rm(root);
});

describe('bootstrap API', () => {
  it('proposes CLAUDE.md and deny rules for an empty harness (no agents)', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/bootstrap` });
    expect(r.statusCode).toBe(200);
    const plan = r.json();
    expect(plan.units.map((u: { name: string }) => u.name).sort()).toEqual(['api', 'web']);
    expect(plan.commands).toEqual(expect.arrayContaining([{ unit: 'web', label: 'lint', command: 'pnpm lint' }]));
    const keys = plan.files.map((f: { key: string }) => f.key);
    expect(keys).toEqual(['project:CLAUDE.md', 'project:.claude/settings.local.json']);
    expect(plan.files[0]).toMatchObject({ scope: 'team', exists: false, checked: true });
    expect(JSON.parse(plan.files[1].after).permissions.deny).toContain('Bash(git push:*)');
    expect(plan.hooks.testGate).toBe(null); // root has no test script
  });

  it('skips what already exists and merges deny rules into existing settings', async () => {
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# existing\n');
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { deny: ['Read(./.env)'] }, env: { A: '1' } }));
    const plan = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/bootstrap` })).json();
    expect(plan.files.map((f: { key: string }) => f.key)).toEqual(['project:.claude/settings.local.json']);
    const merged = JSON.parse(plan.files[0].after);
    expect(merged.env).toEqual({ A: '1' });
    expect(merged.permissions.deny.filter((r: string) => r === 'Read(./.env)')).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/projects/missing/bootstrap' })).statusCode).toBe(404);
  });
});

describe('hook library API', () => {
  it('lists the catalog with status and previews a toggle', async () => {
    const list = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/hook-library` })).json();
    expect(list.map((h: { id: string }) => h.id)).toEqual(['guard-dangerous', 'guard-secrets', 'auto-check', 'test-gate']);
    expect(list.every((h: { installed: boolean }) => !h.installed)).toBe(true);
    const pv = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/hook-library/guard-dangerous/preview`, payload: { enabled: true } });
    expect(pv.statusCode).toBe(200);
    expect(pv.json().after).toContain('aioffice:guard-dangerous');
    expect(JSON.parse(pv.json().after).env).toEqual({ A: '1' });
    // apply through the normal harness write path
    const w = await app.inject({ method: 'POST', url: '/api/harness/write', payload: { projectId, key: pv.json().key, text: pv.json().after, expectedHash: pv.json().hash, reason: '위험 명령 차단 켜기', source: 'hook-library' } });
    expect(w.statusCode).toBe(201);
    const after = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/hook-library` })).json();
    expect(after.find((h: { id: string }) => h.id === 'guard-dangerous').installed).toBe(true);
  });

  it('validates preview input', async () => {
    expect((await app.inject({ method: 'POST', url: `/api/projects/${projectId}/hook-library/nope/preview`, payload: { enabled: true } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/projects/${projectId}/hook-library/test-gate/preview`, payload: { enabled: true } })).statusCode).toBe(422);
    expect((await app.inject({ method: 'POST', url: `/api/projects/${projectId}/hook-library/test-gate/preview`, payload: {} })).statusCode).toBe(400);
  });

  it('records library hook reports from localhost only', async () => {
    const ok = await app.inject({ method: 'POST', url: '/api/hooks/library', payload: { terminalId: 't1', projectId, hookId: 'guard-dangerous', detail: 'git push' } });
    expect(ok.json()).toEqual({ ok: true });
    const list = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/hook-library` })).json();
    expect(list.find((h: { id: string }) => h.id === 'guard-dangerous')).toMatchObject({ firedCount: 1 });
    expect((await app.inject({ method: 'POST', url: '/api/hooks/library', payload: { terminalId: 't', hookId: 'bogus' } })).statusCode).toBe(400);
    expect([401, 403]).toContain((await app.inject({ method: 'POST', url: '/api/hooks/library', remoteAddress: '10.1.1.1', payload: { terminalId: 't', hookId: 'guard-dangerous' } })).statusCode);
  });

  it('role-agent endpoint is gone', async () => {
    expect((await app.inject({ method: 'POST', url: `/api/projects/${projectId}/agents`, payload: { role: 'tester' } })).statusCode).toBe(404);
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm, readFixture, waitFor } from '../test-utils.js';

const FAKE_TTY = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'tools', 'fake-claude', 'src', 'tty.mjs');

let dataDir = '';
let projDir = '';
let cfgDir = '';
let app: FastifyInstance;
let terminalService: typeof import('../core/terminal-service.js')['terminalService'];
let bus: typeof import('../event-bus.js')['eventBus'];

beforeAll(async () => {
  dataDir = tempDir('api');
  projDir = tempDir('proj 한글');
  cfgDir = tempDir('cfg');
  process.env['AI_OFFICE_DATA_DIR'] = dataDir;
  process.env['CLAUDE_BIN'] = `"${process.execPath}" "${FAKE_TTY}"`;
  process.env['CLAUDE_CONFIG_DIR'] = cfgDir;
  // Simulate running inside a Claude Code session: these must not leak into terminals.
  process.env['CLAUDECODE'] = '1';
  process.env['CLAUDE_CODE_CHILD_SESSION'] = '1';
  resetConfig();
  const { buildApp } = await import('../app.js');
  app = await buildApp();
  terminalService = (await import('../core/terminal-service.js')).terminalService;
  bus = (await import('../event-bus.js')).eventBus;
});

afterAll(async () => {
  terminalService.destroyAll();
  await app.close();
  (await import('../db/index.js')).closeDb();
  delete process.env['CLAUDE_BIN'];
  delete process.env['CLAUDECODE'];
  delete process.env['CLAUDE_CODE_CHILD_SESSION'];
  delete process.env['CLAUDE_CONFIG_DIR'];
  await new Promise((r) => setTimeout(r, 300));
  rm(dataDir); rm(projDir); rm(cfgDir);
});

const json = (body: unknown) => ({ payload: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

describe('projects API', () => {
  let projectId = '';

  it('rejects bad bodies and missing folders', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/projects', ...json({}) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/projects', ...json({ rootPath: 'Z:/does/not/exist', name: 'x' }) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/projects', payload: '{bad', headers: { 'content-type': 'application/json' } })).statusCode).toBe(400);
  });

  it('inspects a folder before registration', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/fs/inspect?path=${encodeURIComponent(projDir)}` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ exists: true, isGit: false, recommendedMode: 'team' });
    expect((await app.inject({ method: 'GET', url: '/api/fs/inspect' })).statusCode).toBe(400);
  });

  it('previews the status hook without writing', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/status-hook/preview?rootPath=${encodeURIComponent(projDir)}` });
    expect(r.statusCode).toBe(200);
    expect(r.json().after).toContain('aioffice:status-report');
    expect(fs.existsSync(path.join(projDir, '.claude', 'settings.local.json'))).toBe(false);
  });

  it('creates a project with statusHook and installs it', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/projects', ...json({ rootPath: projDir, name: '테스트', harnessMode: 'team', statusHook: true }) });
    expect(r.statusCode).toBe(201);
    const p = r.json();
    projectId = p.id;
    expect(p).toMatchObject({ name: '테스트', harnessMode: 'team', statusHook: true });
    expect(fs.readFileSync(path.join(projDir, '.claude', 'settings.local.json'), 'utf-8')).toContain('aioffice:status-report');
    const list = (await app.inject({ method: 'GET', url: '/api/projects' })).json();
    expect(list.some((x: { id: string }) => x.id === projectId)).toBe(true);
  });

  it('patches a project', async () => {
    const r = await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, ...json({ harnessMode: 'personal', name: '새 이름' }) });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ harnessMode: 'personal', name: '새 이름' });
    expect((await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, ...json({ harnessMode: 'bogus' }) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, ...json({ rootPath: 'x' }) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/projects/missing', ...json({ name: 'a' }) })).statusCode).toBe(404);
  });

  it('toggles the status hook', async () => {
    let r = await app.inject({ method: 'DELETE', url: `/api/projects/${projectId}/status-hook` });
    expect(r.json()).toEqual({ enabled: false, installed: false });
    r = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/status-hook` });
    expect(r.json()).toEqual({ enabled: false, installed: false });
    r = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/status-hook` });
    expect(r.json()).toEqual({ enabled: true, installed: true });
    expect((await app.inject({ method: 'POST', url: '/api/projects/missing/status-hook' })).statusCode).toBe(404);
  });

  describe('terminals', () => {
    let ptyId = '';
    const output: string[] = [];

    it('creates a terminal with AIOFFICE env and without parent-session markers', async () => {
      const off = bus.on('ws:pty:output', (p) => output.push((p as { data: string }).data));
      const r = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/terminal`, ...json({ cols: 100, rows: 30 }) });
      expect(r.statusCode, r.body).toBe(201);
      ptyId = r.json().ptyId;
      expect(r.json().label).toBe('Terminal 1');
      await waitFor(() => output.join('').includes('FAKE-TTY'), 8000);
      off();
      const line = output.join('').split('FAKE-TTY ')[1]!.split('\r\n')[0]!;
      const info = JSON.parse(line);
      expect(info.env.AIOFFICE_TERMINAL_ID).toBe(ptyId);
      expect(info.env.AIOFFICE_PROJECT_ID).toBe(projectId);
      expect(info.env.AIOFFICE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(info.env.CLAUDECODE).toBeNull();
      expect(info.env.CLAUDE_CODE_CHILD_SESSION).toBeNull();
      expect(info.argv).toEqual([]);
      expect(path.resolve(info.cwd)).toBe(path.resolve(projDir));
    });

    it('lists terminals and their status', async () => {
      const list = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/terminals` })).json();
      expect(list).toEqual([{ ptyId, index: 1, label: 'Terminal 1' }]);
      const st = (await app.inject({ method: 'GET', url: '/api/terminals/status' })).json();
      expect(st.find((s: { ptyId: string }) => s.ptyId === ptyId)).toMatchObject({ state: 'starting', projectId });
    });

    it('keeps a screen snapshot for re-attach', async () => {
      terminalService.write(ptyId, 'hello');
      let snap = '';
      const deadline = Date.now() + 5000;
      while (!snap.includes('echo:hello') && Date.now() < deadline) {
        snap = (await terminalService.snapshot(ptyId))?.data ?? '';
        if (!snap.includes('echo:hello')) await new Promise((r) => setTimeout(r, 50));
      }
      expect(snap).toContain('echo:hello');
    });

    it('applies hook reports to the terminal status', async () => {
      const send = (name: string) => app.inject({ method: 'POST', url: `/api/hooks/x`, ...json({ terminalId: ptyId, projectId, payload: readFixture(`hooks/${name}.json`) }) });
      expect((await send('UserPromptSubmit')).json()).toEqual({ ok: true, state: 'working' });
      expect((await send('Notification-permission_prompt')).json().state).toBe('waiting');
      expect((await send('Stop')).json().state).toBe('done');
      const seen = await app.inject({ method: 'POST', url: `/api/terminals/${ptyId}/seen` });
      expect(seen.json()).toMatchObject({ state: 'idle', seen: true });
      expect((await app.inject({ method: 'POST', url: '/api/terminals/missing/seen' })).statusCode).toBe(404);
    });

    it('validates hook reports', async () => {
      expect((await app.inject({ method: 'POST', url: '/api/hooks/Stop', ...json({}) })).statusCode).toBe(400);
      expect((await app.inject({ method: 'POST', url: '/api/hooks/Stop', ...json({ terminalId: 't', payload: { no: 'event' } }) })).statusCode).toBe(400);
      const unknown = await app.inject({ method: 'POST', url: '/api/hooks/Stop', ...json({ terminalId: 'nobody', payload: { hook_event_name: 'Stop' } }) });
      expect(unknown.json()).toEqual({ ok: true, state: null });
    });

    it('rejects hook reports and API calls from other machines', async () => {
      const r = await app.inject({ method: 'POST', url: '/api/hooks/Stop', remoteAddress: '10.0.0.5', ...json({ terminalId: ptyId, payload: { hook_event_name: 'Stop' } }) });
      expect([401, 403]).toContain(r.statusCode);
    });

    it('renames with validation', async () => {
      expect((await app.inject({ method: 'PATCH', url: `/api/terminals/${ptyId}`, ...json({ label: '  api 작업  ' }) })).json()).toEqual({ ok: true, label: 'api 작업' });
      expect((await app.inject({ method: 'PATCH', url: `/api/terminals/${ptyId}`, ...json({ label: '' }) })).statusCode).toBe(400);
      expect((await app.inject({ method: 'PATCH', url: '/api/terminals/missing', ...json({ label: 'x' }) })).statusCode).toBe(404);
    });

    it('rejects invalid terminal bodies and unknown projects', async () => {
      expect((await app.inject({ method: 'POST', url: `/api/projects/${projectId}/terminal`, ...json({ cols: 0 }) })).statusCode).toBe(400);
      expect((await app.inject({ method: 'POST', url: `/api/projects/${projectId}/terminal`, ...json({ resumeSessionId: 'latest' }) })).statusCode).toBe(400);
      expect((await app.inject({ method: 'POST', url: '/api/projects/missing/terminal', ...json({}) })).statusCode).toBe(404);
    });

    it('resumes a session with --resume <id>', async () => {
      const sid = '9349763c-b1db-4522-bb5f-f5d8099a69ef';
      const out: string[] = [];
      const off = bus.on('ws:pty:output', (p) => { if ((p as { ptyId: string }).ptyId) out.push((p as { data: string }).data); });
      const r = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/terminal`, ...json({ resumeSessionId: sid }) });
      expect(r.statusCode).toBe(201);
      expect(r.json().label).toMatch(/^재개/);
      await waitFor(() => out.join('').includes(sid), 8000);
      off();
      expect(out.join('')).toContain('"--resume"');
      expect((await app.inject({ method: 'DELETE', url: `/api/terminals/${r.json().ptyId}` })).statusCode).toBe(204);
    });

    it('closes a terminal (Ctrl-C x2) and removes it', async () => {
      expect((await app.inject({ method: 'DELETE', url: `/api/terminals/${ptyId}` })).statusCode).toBe(204);
      await waitFor(() => !terminalService.has(ptyId), 6000);
      const list = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/terminals` })).json();
      expect(list.find((t: { ptyId: string }) => t.ptyId === ptyId)).toBeUndefined();
      expect((await app.inject({ method: 'DELETE', url: `/api/terminals/${ptyId}` })).statusCode).toBe(404);
    });
  });

  it('lists sessions from the transcript folder of the project account', async () => {
    const { transcriptDir } = await import('../claude/transcript.js');
    const project = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}` })).json();
    const d = transcriptDir(cfgDir, project.rootPath);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, '9349763c-b1db-4522-bb5f-f5d8099a69ef.jsonl'),
      JSON.stringify({ type: 'user', timestamp: '2026-11-26T01:00:00.000Z', message: { content: '로그인 고쳐줘' } }) + '\n');
    const r = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/sessions` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual([expect.objectContaining({ sessionId: '9349763c-b1db-4522-bb5f-f5d8099a69ef', firstPrompt: '로그인 고쳐줘', openIn: null })]);
    expect((await app.inject({ method: 'GET', url: '/api/projects/missing/sessions' })).statusCode).toBe(404);
  });

  it('deletes a project, closes its terminals and removes our hook', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/terminal`, ...json({}) });
    const tid = r.json().ptyId;
    expect((await app.inject({ method: 'DELETE', url: `/api/projects/${projectId}` })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${projectId}` })).statusCode).toBe(404);
    const settings = JSON.parse(fs.readFileSync(path.join(projDir, '.claude', 'settings.local.json'), 'utf-8'));
    expect(JSON.stringify(settings)).not.toContain('aioffice:status-report');
    await waitFor(() => !terminalService.has(tid), 6000);
  });
});

describe('config API', () => {
  it('reads and updates claude models', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/config' })).json()).toEqual({ terminalModel: '', oneshotModel: 'haiku' });
    const r = await app.inject({ method: 'PATCH', url: '/api/config', ...json({ terminalModel: 'sonnet' }) });
    expect(r.json()).toEqual({ terminalModel: 'sonnet', oneshotModel: 'haiku' });
    expect(fs.readFileSync(path.join(dataDir, 'config.yaml'), 'utf-8')).toContain('terminalModel: sonnet');
    expect((await app.inject({ method: 'PATCH', url: '/api/config', ...json({ terminalModel: 'a b; rm' }) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/config', ...json({ oneshotModel: '' }) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/config', ...json({ other: 1 }) })).statusCode).toBe(400);
    await app.inject({ method: 'PATCH', url: '/api/config', ...json({ terminalModel: '' }) });
  });
});

describe('health', () => {
  it('doctor includes hook-format compatibility', async () => {
    const { hookCompat } = await import('../doctor.js');
    expect(hookCompat('2.1.332 (Claude Code)')).toMatch(/^호환/);
    expect(hookCompat('2.1.400 (Claude Code)')).toMatch(/^호환/);
    expect(hookCompat('3.0.0 (Claude Code)')).toMatch(/주의$/);
    expect(hookCompat('garbage')).toMatch(/주의$/);
  });
});

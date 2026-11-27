import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';

const SID = '33333333-2222-4333-8444-555555555555';

/** Transcript lines in the shape Claude Code 2.1.x writes for crashing hooks. */
function hookErrorLines(missingScript: string, localCmd: string): string {
  const at = new Date().toISOString();
  const crash = (cmd: string, ev: string, err: string) => JSON.stringify({
    type: 'attachment', timestamp: at, uuid: Math.random().toString(36),
    attachment: { type: 'hook_non_blocking_error', hookName: `${ev}:Bash`, hookEvent: ev, toolUseID: 't', command: cmd, exitCode: 1, stdout: '', durationMs: 5,
      stderr: `Failed with non-blocking status code: node:internal/modules/cjs/loader:1459\r\n  throw err;\r\n  ^\r\n\r\n${err}\r\n    at Module._resolveFilename (node:internal)` },
  });
  return [
    JSON.stringify({ type: 'user', timestamp: at, message: { role: 'user', content: '작업해줘' } }),
    crash(`node "${missingScript}" PreToolUse`, 'PreToolUse', `Error: Cannot find module '${missingScript}'`),
    crash(`node "${missingScript}" PostToolUse`, 'PostToolUse', `Error: Cannot find module '${missingScript}'`),
    crash(localCmd, 'PostToolUse', 'Error: lint config not found'),
    crash(localCmd, 'PostToolUse', 'Error: lint config not found'),
    crash('node "${CLAUDE_PLUGIN_ROOT}/x.mjs"', 'Stop', 'Error: plugin broke'),
    crash('node "${CLAUDE_PLUGIN_ROOT}/x.mjs"', 'Stop', 'Error: plugin broke'),
    JSON.stringify({ type: 'system', subtype: 'stop_hook_summary', timestamp: at, hookCount: 2, preventedContinuation: false,
      hookInfos: [{ command: `node "${missingScript}" Stop`, durationMs: 3 }, { command: 'node ok.mjs', durationMs: 3 }],
      hookErrors: [`Failed with non-blocking status code: Error: Cannot find module '${missingScript}'`], failedHookErrorIndexes: [0] }),
  ].join('\n') + '\n';
}

describe('failing hooks → proposals', () => {
  let dataDir = ''; let cfg = ''; let a = ''; let b = '';
  let app: FastifyInstance;
  let pa = ''; let pb = '';
  let missing = '';
  const localCmd = 'node -e "process.exit(1)" lint';

  beforeAll(async () => {
    dataDir = tempDir('hkerr'); cfg = tempDir('hkerr-cfg'); a = tempDir('hkerr-a'); b = tempDir('hkerr-b');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    process.env['CLAUDE_CONFIG_DIR'] = cfg;
    resetConfig();
    missing = path.join(cfg, 'gone-widget', 'hook.js');
    // global settings: the vanished script under 4 events, plus keys that must survive
    const hook = (ev: string) => [{ hooks: [{ type: 'command', command: `node "${missing}" ${ev}` }] }];
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({
      model: 'sonnet', permissions: { allow: ['Read'] },
      hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${missing}" PreToolUse` }, { type: 'command', command: 'node keep.mjs' }] }], PostToolUse: hook('PostToolUse'), Stop: hook('Stop'), SessionEnd: hook('SessionEnd') },
    }, null, 2));
    // project A: a local hook whose script exists but fails every time
    fs.mkdirSync(path.join(a, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(a, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: localCmd }] }] } }, null, 2));

    const { buildApp } = await import('../app.js');
    app = await buildApp();
    pa = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: a, name: 'alpha', statusHook: false } })).json().id;
    pb = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: b, name: 'beta', statusHook: false } })).json().id;
    const { transcriptDir } = await import('../claude/transcript.js');
    for (const root of [a, b]) {
      const d = transcriptDir(cfg, root.replace(/\\/g, '/'));
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, `${SID}.jsonl`), hookErrorLines(missing, localCmd));
    }
  });
  afterAll(async () => {
    await app.close();
    (await import('../db/index.js')).closeDb();
    delete process.env['CLAUDE_CONFIG_DIR'];
    rm(dataDir); rm(cfg); rm(a); rm(b);
  });

  const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });

  it('the transcript reader turns hook crashes (attachments and Stop summaries) into timeline items', async () => {
    const { parseTranscript } = await import('../claude/transcript-reader.js');
    const { transcriptDir } = await import('../claude/transcript.js');
    const { timeline, stats } = await parseTranscript(path.join(transcriptDir(cfg, a.replace(/\\/g, '/')), `${SID}.jsonl`), { timelineLimit: 1000, keepDetail: '__none__' });
    const errs = timeline.filter((i) => i.kind === 'hook_error');
    expect(stats.hookErrors).toBe(7);
    expect(errs).toHaveLength(7);
    expect(errs[0]!.text).toBe(`PreToolUse 훅 실패: Error: Cannot find module '${missing}'`);
    expect(errs[6]).toMatchObject({ hookEvent: 'Stop', command: `node "${missing}" Stop` });
  });

  it('a vanished script becomes ONE proposal that removes every registration from the global settings', async () => {
    expect((await post('/api/ratchet/scan', { projectId: pa })).statusCode).toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/api/ratchet' })).json() as Array<{ id: number; signal: string; action: string; targetKey: string; title: string; projectId: string; occurrences: number }>;
    const hooks = list.filter((c) => c.signal === 'hook-error');
    // the plugin hook is not in any settings file → not proposed
    expect(hooks.map((c) => c.targetKey).sort()).toEqual(['global:settings.json', 'project:.claude/settings.local.json']);
    const g = hooks.find((c) => c.targetKey === 'global:settings.json')!;
    expect(g).toMatchObject({ action: 'unhook', occurrences: 3 });
    expect(g.title).toBe(`훅 스크립트가 없어 매번 실패: ${missing}`);

    const d = (await app.inject({ method: 'GET', url: `/api/ratchet/${g.id}` })).json() as { draft: { before: string; after: string; scope: string } };
    expect(d.draft.scope).toBe('global');
    const after = JSON.parse(d.draft.after);
    expect(d.draft.after).not.toContain('gone-widget');
    expect(after.model).toBe('sonnet');
    expect(after.permissions).toEqual({ allow: ['Read'] });
    expect(after.hooks).toEqual({ PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node keep.mjs' }] }] }); // SessionEnd too, though it never failed

    const local = hooks.find((c) => c.targetKey === 'project:.claude/settings.local.json')!;
    expect(local.title).toContain('훅이 반복해서 실패');
    const ld = (await app.inject({ method: 'GET', url: `/api/ratchet/${local.id}` })).json() as { draft: { after: string }; candidate: { prescription: string } };
    expect(JSON.parse(ld.draft.after)).toEqual({});
    expect(ld.candidate.prescription).toContain('lint config not found');
  });

  it('the same global hook failing in another project is not proposed twice', async () => {
    await post('/api/ratchet/scan', { projectId: pb });
    const list = (await app.inject({ method: 'GET', url: '/api/ratchet' })).json() as Array<{ signal: string; projectId: string }>;
    expect(list.filter((c) => c.signal === 'hook-error' && c.projectId === pb)).toHaveLength(0);
  });

  it('after the approved write the hook is gone and nothing is proposed again', async () => {
    const list = (await app.inject({ method: 'GET', url: '/api/ratchet' })).json() as Array<{ id: number; targetKey: string; signal: string }>;
    const g = list.find((c) => c.signal === 'hook-error' && c.targetKey === 'global:settings.json')!;
    const d = (await app.inject({ method: 'GET', url: `/api/ratchet/${g.id}` })).json() as { draft: { key: string; after: string; hash: string } };
    const w = await post('/api/harness/write', { projectId: pa, key: d.draft.key, text: d.draft.after, expectedHash: d.draft.hash, reason: '실패하는 훅 삭제', source: 'proposal' });
    expect(w.statusCode, w.body).toBe(201);
    expect((await post(`/api/ratchet/${g.id}/applied`, { changeId: w.json().id })).statusCode).toBe(200);
    expect(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf-8')).not.toContain('gone-widget');
    const r = (await post('/api/ratchet/scan', { projectId: pb })).json() as { created: number };
    expect(r.created).toBe(0);
  });
});

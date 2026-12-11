import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm, FIXTURES } from '../test-utils.js';
import { verdict } from './danger.js';

const SID = '11111111-2222-4333-8444-555555555555';
const SID2 = '22222222-2222-4333-8444-555555555555';

describe('pure helpers', async () => {
  const r = await import('./ratchet.js');
  it('CORRECTION matches Korean and English corrections only', () => {
    for (const s of ['그거 말고 pnpm', '하지 마', 'no, use pnpm', "don't push", '다시 해']) expect(r.CORRECTION.test(s)).toBe(true);
    for (const s of ['회원 탈퇴 기능 추가해줘', '아니 그거 말고', '아냐 local.yml 보면 있어', '아니메이션 추가', 'nothing to do', '좋아 진행해', '왜 npm을 써?']) {
      expect(r.CORRECTION.test(s)).toBe(false);
    }
  });

  it('insertRuleLine puts the rule at the end of the rules section', () => {
    expect(r.insertRuleLine('# x\n\n## 규칙\n- a\n\n## 구조\n- b\n', '새 규칙')).toBe('# x\n\n## 규칙\n- a\n- 새 규칙\n\n## 구조\n- b\n');
    expect(r.insertRuleLine('# x\n- intro\n', '새 규칙')).toBe('# x\n- intro\n\n## 규칙\n- 새 규칙\n');
    expect(r.insertRuleLine('', '- 새 규칙')).toBe('## 규칙\n- 새 규칙\n');
    expect(r.insertRuleLine('## Rules\n- a\n', 'b')).toBe('## Rules\n- a\n- b\n');
  });

  it('danger.ts mirrors guard-dangerous.mjs', async () => {
    const url = 'file:///' + path.resolve(import.meta.dirname, '..', '..', 'hook-library', 'guard-dangerous.mjs').replace(/\\/g, '/').replace(/^\//, '');
    const mjs = await import(url) as { verdict(c: string): string | null };
    for (const c of ['git push', 'rm -rf x', 'rm -f a', 'DROP TABLE a', 'git reset --hard', 'ls', 'Remove-Item -Recurse x', 'git pull']) {
      expect(verdict(c)).toBe(mjs.verdict(c) !== null);
    }
  });

  it('noiseError skips refusals, misuse and bare cd', () => {
    expect(r.noiseError('Bash cd C:/x', 'Exit code 1')).toBe(true);
    expect(r.noiseError('ExitPlanMode', "The user doesn't want to proceed with this tool use.")).toBe(true);
    expect(r.noiseError('Edit a.ts', '<tool_use_error>String to replace not found</tool_use_error>')).toBe(true);
    expect(r.noiseError('Bash sed -i x', 'The server-side auto mode classifier gave no verdict')).toBe(true);
    expect(r.noiseError('Bash npm install', 'npm ERR! code ERESOLVE')).toBe(false);
  });

  it('signalsFromTimeline', () => {
    const s = r.signalsFromTimeline('s1', [
      { kind: 'tool', at: 't1', text: 'Bash npm install --save x', isError: true, result: 'npm ERR!\nmore', toolUseId: 'a' },
      { kind: 'tool', at: 't2', text: 'Bash git push origin main', isError: true, denial: 'permission-rule', toolUseId: 'b' },
      { kind: 'text', at: 't3', text: 'done' },
      { kind: 'prompt', at: 't4', text: '그거 말고 pnpm 써' },
      { kind: 'tool', at: 't4b', text: 'Read api/src/main/resources/local.yml', toolUseId: 'c' },
      { kind: 'text', at: 't4c', text: 'local.yml에\n테스트 주소가 있습니다' },
      { kind: 'gate', at: 't5', text: 'x' },
      { kind: 'prompt', at: 't6', text: '좋아' },
    ]);
    expect(s.map((x) => `${x.signal}:${x.key}`)).toEqual(['repeat-error:Bash npm install', 'repeat-denial:Bash git push', 'correction:그거 말고 pnpm 써', 'gate:stop-blocked']);
    expect(s[2]!.evidence.text).toContain('직전: done');
    expect(s[2]!.evidence.text).toContain('→ 이후: Read api/src/main/resources/local.yml → 결론: local.yml에 테스트 주소가 있습니다');
  });

  it('a correction Claude did not act on (no tool use before the next prompt) is not a signal', () => {
    const s = r.signalsFromTimeline('s1', [
      { kind: 'text', at: 't1', text: '테스트 서버 주소는 없습니다' },
      { kind: 'prompt', at: 't2', text: '그거 말고 local.yml 보면 있어' },
      { kind: 'text', at: 't3', text: '네, 알겠습니다' },
      { kind: 'prompt', at: 't4', text: '그거 말고 다른 거' }, // session ends right after
    ]);
    expect(s).toEqual([]);
  });

  it('defaultDraft for a correction has no placeholder rule', () => {
    const d = r.defaultDraft('correction', 'k', '아냐 local.yml 보면 있어', { root: path.resolve('.'), mode: 'personal', installedHooks: new Set() });
    expect(d.rule).toBeNull();
    expect(d.prescription).toContain('Claude로 규칙 쓰기');
  });
});

describe('ratchet API', () => {
  let dataDir = ''; let cfg = ''; let root = '';
  let app: FastifyInstance;
  let projectId = '';
  let assist: typeof import('./harness/assist.js');

  beforeAll(async () => {
    dataDir = tempDir('rat'); cfg = tempDir('rat-cfg'); root = tempDir('rat-proj');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    process.env['CLAUDE_CONFIG_DIR'] = cfg;
    resetConfig();
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# shop\n\n## 규칙\n- DTO는 dto에\n');
    const { buildApp } = await import('../app.js');
    app = await buildApp();
    assist = await import('./harness/assist.js');
    projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: root, name: 'shop' } })).json().id;
    const { transcriptDir } = await import('../claude/transcript.js');
    const d = transcriptDir(cfg, (await app.inject({ method: 'GET', url: `/api/projects/${projectId}` })).json().rootPath);
    fs.mkdirSync(d, { recursive: true });
    // The recorded sample ends right after the correction; append Claude acting on it (a Read) so it counts.
    const actOn = JSON.stringify({ sessionId: SID, type: 'assistant', timestamp: '2026-11-26T01:00:40.000Z', message: { id: 'msg_x', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_fix', name: 'Read', input: { file_path: 'C:\\work\\shop\\package.json' } }] } });
    const sample = fs.readFileSync(path.join(FIXTURES, 'transcripts', 'sample.jsonl'), 'utf-8').replace(/\n?$/, '\n') + actOn + '\n';
    fs.writeFileSync(path.join(d, `${SID}.jsonl`), sample);
    fs.writeFileSync(path.join(d, `${SID2}.jsonl`), sample); // second session → repeats
  });
  afterAll(async () => {
    assist.setAssistRunner(null);
    await app.close();
    (await import('../db/index.js')).closeDb();
    delete process.env['CLAUDE_CONFIG_DIR'];
    rm(dataDir); rm(cfg); rm(root);
  });

  const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });

  it('scan stores heuristic signals as patterns (no badge), idempotently', async () => {
    const r = (await post('/api/ratchet/scan', { projectId })).json();
    expect(r).toMatchObject({ created: 0, patterns: 4 });
    const list = (await app.inject({ method: 'GET', url: `/api/ratchet?projectId=${projectId}` })).json();
    const by = (sig: string) => list.find((c: { signal: string }) => c.signal === sig);
    expect(by('repeat-error')).toMatchObject({ title: 'npm 사용으로 실패 반복', category: 'unknown', action: 'rule', occurrences: 2, rule: '패키지 매니저는 pnpm만 사용한다 (npm, yarn 금지)', targetKey: 'project:CLAUDE.md' });
    expect(by('repeat-denial')).toMatchObject({ category: 'violated', action: 'hook', hookId: 'guard-dangerous', occurrences: 2 });
    expect(by('correction')).toMatchObject({ signal: 'correction', occurrences: 2 });
    expect(by('gate')).toMatchObject({ category: 'unaware' });
    expect(list.every((c: { status: string }) => c.status === 'pattern')).toBe(true);
    expect((await post('/api/ratchet/scan', { projectId })).json()).toEqual({ created: 0, updated: 0, patterns: 0 });
    // patterns are not counted on the badge
    expect((await app.inject({ method: 'GET', url: '/api/ratchet/summary' })).json()).toEqual({});
    // the user promotes one → it becomes an open proposal
    const pr = (await post(`/api/ratchet/${by('repeat-error').id}/promote`, {})).json();
    expect(pr.status).toBe('open');
    expect((await post(`/api/ratchet/${by('repeat-error').id}/promote`, {})).statusCode).toBe(409);
    expect((await app.inject({ method: 'GET', url: '/api/ratchet/summary' })).json()).toEqual({ [projectId]: 1 });
    expect((await app.inject({ method: 'GET', url: `/api/ratchet?projectId=${projectId}&status=pattern` })).json()).toHaveLength(3);
    expect((await app.inject({ method: 'GET', url: '/api/ratchet?status=bogus' })).statusCode).toBe(400);
  });

  it('a scene picked in the run log becomes an open proposal once', async () => {
    const body = { projectId, sessionId: 's9', at: '2026-12-10T00:00:00Z', text: '사용자: 그 폴더 말고 web-api에서 해', toolUseId: null, note: 'web-api 위치' };
    const c = (await post('/api/ratchet/manual', body)).json();
    expect(c).toMatchObject({ signal: 'manual', status: 'open', action: 'rule', rule: null, targetKey: 'project:CLAUDE.md' });
    expect(c.evidence[1].text).toContain('web-api 위치');
    expect((await post('/api/ratchet/manual', body)).json().id).toBe(c.id);
    expect((await post('/api/ratchet/manual', { projectId, sessionId: 's9' })).statusCode).toBe(400);
    expect((await post('/api/ratchet/manual', { ...body, projectId: 'nope' })).statusCode).toBe(404);
    await post(`/api/ratchet/${c.id}/reject`, {});
  });

  it('draft inserts the rule into the live file; custom draft is kept until cleared', async () => {
    const list = (await app.inject({ method: 'GET', url: `/api/ratchet?projectId=${projectId}` })).json();
    const c = list.find((x: { signal: string }) => x.signal === 'repeat-error');
    let d = (await app.inject({ method: 'GET', url: `/api/ratchet/${c.id}` })).json();
    expect(d.draft.after).toBe('# shop\n\n## 규칙\n- DTO는 dto에\n- 패키지 매니저는 pnpm만 사용한다 (npm, yarn 금지)\n');
    expect(d.draft.scope).toBe('team');
    // the file changes → the draft follows
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# shop\n\n## 규칙\n- DTO는 dto에\n- 새로 생긴 줄\n');
    d = (await app.inject({ method: 'GET', url: `/api/ratchet/${c.id}` })).json();
    expect(d.draft.after).toContain('- 새로 생긴 줄\n- 패키지 매니저는 pnpm만');
    // custom draft
    d = (await app.inject({ method: 'PATCH', url: `/api/ratchet/${c.id}`, payload: { draft: 'custom\n' } })).json();
    expect(d.draft.after).toBe('custom\n');
    d = (await app.inject({ method: 'PATCH', url: `/api/ratchet/${c.id}`, payload: { draft: null } })).json();
    expect(d.draft.after).toContain('pnpm만');
  });

  it('hook-type draft previews the library hook', async () => {
    const c = (await app.inject({ method: 'GET', url: `/api/ratchet?projectId=${projectId}` })).json().find((x: { signal: string }) => x.signal === 'repeat-denial');
    const d = (await app.inject({ method: 'GET', url: `/api/ratchet/${c.id}` })).json();
    expect(d.draft.key).toBe('project:.claude/settings.local.json');
    expect(d.draft.after).toContain('aioffice:guard-dangerous');
  });

  it('classify with the model rewrites title/rule; bad output → 502', async () => {
    const c = (await app.inject({ method: 'GET', url: `/api/ratchet?projectId=${projectId}` })).json().find((x: { signal: string }) => x.signal === 'correction');
    // before Claude writes it: no rule, the draft changes nothing (approve stays disabled in the UI)
    const before = (await app.inject({ method: 'GET', url: `/api/ratchet/${c.id}` })).json();
    expect(before.candidate.rule).toBeNull();
    expect(before.draft.after).toBe(before.draft.before);
    expect(before.candidate.evidence[0].text).toContain('→ 이후: Read');
    let prompt = '';
    assist.setAssistRunner(async (p) => { prompt = p; return '```json\n{"category":"unknown","title":"pnpm 정정","prescription":"한 줄","rule":"패키지 매니저는 pnpm"}\n```'; });
    const r = await post(`/api/ratchet/${c.id}/classify`, {});
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().candidate).toMatchObject({ title: 'pnpm 정정', rule: '패키지 매니저는 pnpm' });
    expect(r.json().draft.after).toContain('- 패키지 매니저는 pnpm\n');
    expect(prompt).toContain('그거 말고 pnpm 써');
    assist.setAssistRunner(async () => 'nope');
    expect((await post(`/api/ratchet/${c.id}/classify`, {})).statusCode).toBe(502);
  });

  it('reject never re-proposes; applied records the change', async () => {
    const list = (await app.inject({ method: 'GET', url: `/api/ratchet?projectId=${projectId}` })).json();
    const gate = list.find((x: { signal: string }) => x.signal === 'gate');
    const rj = (await post(`/api/ratchet/${gate.id}/reject`, { reason: '테스트 게이트로 충분' })).json();
    expect(rj).toMatchObject({ status: 'rejected', rejectReason: '테스트 게이트로 충분' });
    expect((await post(`/api/ratchet/${gate.id}/reject`, {})).statusCode).toBe(409);

    const err = list.find((x: { signal: string }) => x.signal === 'repeat-error');
    const d = (await app.inject({ method: 'GET', url: `/api/ratchet/${err.id}` })).json();
    const w = await post('/api/harness/write', { projectId, key: d.draft.key, text: d.draft.after, expectedHash: d.draft.hash, reason: `제안: ${err.title}`, source: 'proposal' });
    expect(w.statusCode).toBe(201);
    const ap = (await post(`/api/ratchet/${err.id}/applied`, { changeId: w.json().id })).json();
    expect(ap).toMatchObject({ status: 'applied', changeId: w.json().id });

    // rescan: nothing new, rejected/applied untouched
    expect((await post('/api/ratchet/scan', { projectId })).json().created).toBe(0);
    const after = (await app.inject({ method: 'GET', url: `/api/ratchet?projectId=${projectId}&status=pattern` })).json();
    expect(after.map((x: { signal: string }) => x.signal).sort()).toEqual(['correction', 'repeat-denial']);
    expect((await app.inject({ method: 'GET', url: '/api/ratchet/999' })).statusCode).toBe(404);
  });

  it('guard hook reports become candidates when repeated', async () => {
    for (let i = 0; i < 2; i++) {
      await post('/api/hooks/library', { terminalId: 't', projectId, hookId: 'guard-secrets', detail: 'AI Office 비밀 파일 보호: 비밀 파일은 열거나 고치지 않습니다: C:/x/.env' });
    }
    expect((await post('/api/ratchet/scan', { projectId })).json()).toMatchObject({ created: 0, patterns: 1 });
    const g = (await app.inject({ method: 'GET', url: `/api/ratchet?projectId=${projectId}` })).json().find((x: { signal: string }) => x.signal === 'guard');
    expect(g).toMatchObject({ occurrences: 2, category: 'unknown' });
  });
});

describe('project deletion', () => {
  it('removes the project candidates', async () => {
    const dir = tempDir('rat-del');
    const data = tempDir('rat-del-data');
    process.env['AI_OFFICE_DATA_DIR'] = data;
    resetConfig();
    const { closeDb, getDb } = await import('../db/index.js');
    closeDb();
    const ps = await import('./project-service.js');
    const id = ps.createProject(dir, 'del');
    getDb().prepare(`INSERT INTO ratchet_candidate (project_id, fingerprint, signal, category, title, prescription, action, target_key, evidence_json) VALUES (?, 'f', 'correction', 'unknown', 't', 'p', 'rule', 'project:CLAUDE.md', '[]')`).run(id);
    // migration 010: only untouched open placeholder corrections are dropped
    const ins = getDb().prepare(`INSERT INTO ratchet_candidate (project_id, fingerprint, signal, category, title, prescription, action, target_key, rule, status, custom_draft, evidence_json) VALUES (?, ?, 'correction', 'unknown', 't', 'p', 'rule', 'project:CLAUDE.md', ?, ?, ?, '[]')`);
    ins.run(id, 'ph-open', '(정정 "아냐"을 규칙으로 정리해 주세요)', 'open', null);
    ins.run(id, 'ph-rejected', '(정정 "아냐"을 규칙으로 정리해 주세요)', 'rejected', null);
    ins.run(id, 'ph-edited', '(정정 "아냐"을 규칙으로 정리해 주세요)', 'open', 'custom\n');
    ins.run(id, 'real', '테스트 주소는 local.yml에서 확인한다', 'open', null);
    getDb().exec(fs.readFileSync(path.join(import.meta.dirname, '..', 'db', 'migrations', '010_drop_placeholder_corrections.sql'), 'utf-8'));
    const left = getDb().prepare(`SELECT fingerprint FROM ratchet_candidate WHERE project_id = ? AND fingerprint != 'f' ORDER BY fingerprint`).all(id).map((x) => x['fingerprint']);
    expect(left).toEqual(['ph-edited', 'ph-rejected', 'real']);
    await ps.deleteProject(id);
    expect(getDb().prepare(`SELECT COUNT(*) AS n FROM ratchet_candidate WHERE project_id = ?`).get(id)!['n']).toBe(0);
    closeDb();
    rm(dir); rm(data);
  });
});

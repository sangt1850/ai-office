import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../../../config.js';
import { tempDir, rm, FIXTURES, waitFor } from '../../../test-utils.js';
import { RecordAssembler, classify, type LogRecord, type ParsedIssue, type SourceKind } from './parse.js';
import { maskText, maskSqlLiterals, normalizeForFingerprint } from './mask.js';

const fx = (n: string) => fs.readFileSync(path.join(FIXTURES, 'logs', n), 'utf-8');

function parseAll(text: string, kind: SourceKind): ParsedIssue[] {
  const out: ParsedIssue[] = [];
  const asm = new RecordAssembler((r: LogRecord) => { const p = classify(r, kind); if (p) out.push(p); });
  for (const l of text.split('\n')) asm.push(l);
  asm.flush();
  return out;
}

describe('masking', () => {
  it('hides personal data and secrets', () => {
    const t = maskText('mail hong@example.com tel 010-1234-5678 rrn 900101-1234567 card 1234-5678-9012-3456 biz 123-45-67890 '
      + 'password=hunter2 "token": "abc.def" Bearer abcdefghijklmnop jdbc:postgresql://crm:pa55@db.local:5432/crm eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl');
    for (const leak of ['hong@example.com', '010-1234-5678', '900101-1234567', '1234-5678-9012-3456', '123-45-67890', 'hunter2', 'abc.def', 'abcdefghijklmnop', 'pa55', 'eyJhbGciOi']) {
      expect(t).not.toContain(leak);
    }
    expect(t).toContain('<EMAIL>');
    expect(t).toContain('***:***@db.local');
  });
  it('replaces SQL literals', () => {
    expect(maskSqlLiterals("SELECT * FROM t WHERE a = 'x' AND b IN (1, 2) AND c >= 10 LIMIT 5"))
      .toBe('SELECT * FROM t WHERE a = ? AND b IN ( ?, ?) AND c >= ? LIMIT ?');
  });
  it('normalises fingerprints across ids and values', () => {
    expect(normalizeForFingerprint('결과 0건. userId=tester01, corpCd=ACME')).toBe(normalizeForFingerprint('결과 0건. userId=tester02, corpCd=BETA'));
    expect(normalizeForFingerprint('timed out after 30007ms')).toBe(normalizeForFingerprint('timed out after 30012ms'));
  });
});

describe('parsing CRM-style logs', () => {
  it('groups the error log into issues with root causes, culprits and masking', () => {
    const issues = parseAll(fx('crm-error.log'), 'error');
    const fps = new Set(issues.map((i) => i.fingerprint));
    // 2 business errors (same), 2 Hikari timeouts (same), NPE, startup failure
    expect(issues).toHaveLength(6);
    expect(fps.size).toBe(4);

    const biz = issues.filter((i) => i.title.includes('사업장 환경설정'));
    expect(biz).toHaveLength(2);
    expect(biz[0]!.kind).toBe('other');
    expect(biz[0]!.title.startsWith('사업장 환경설정')).toBe(true);
    expect(biz[0]!.culprit).toBe('BizSettingService.java:43');
    expect(biz[0]!.fingerprint).toBe(biz[1]!.fingerprint);

    const hikari = issues.filter((i) => i.title.startsWith('SQLTransientConnectionException'));
    expect(hikari).toHaveLength(2);
    expect(hikari[0]!.kind).toBe('sql');
    expect(hikari[0]!.fingerprint).toBe(hikari[1]!.fingerprint);
    expect(hikari[0]!.culprit).toBe('bb.crm.mobile.login.service.MobileLoginService.findSessionMember(MobileLoginService.java:74)');
    expect(hikari[0]!.at).toBe(new Date(2026, 10, 24, 15, 11, 17).getTime());

    const npe = issues.find((i) => i.title.startsWith('NullPointerException'))!;
    expect(npe).toMatchObject({ kind: 'app', culprit: 'bb.crm.member.service.MemberService.normalize(MemberService.java:210)' });
    expect(npe.text).not.toContain('hong.gildong@example.com');
    expect(npe.text).not.toContain('010-1234-5678');
    expect(npe.text).not.toContain('abcd1234secret');

    const start = issues.find((i) => i.kind === 'startup')!;
    expect(start.title).toBe('시작 실패: Web server failed to start. Port 6301 was already in use.');
  });

  it('keeps only failed SQL from the jdbc log, with the statement and its stack, never the result table', () => {
    const issues = parseAll(fx('crm-jdbc.log'), 'jdbc');
    expect(issues).toHaveLength(2);
    expect(issues[0]!.kind).toBe('sql');
    expect(issues[0]!.title).toBe('PSQLException: ERROR: column "pay_day" of relation "biz_setting" does not exist');
    expect(issues[0]!.sql).toContain('UPDATE CRM.BIZ_SETTING');
    expect(issues[0]!.culprit).toBe('bb.crm.biz.mapper.BizSettingMapper.update(BizSettingMapper.java:31)');
    // Different literal values, same statement → same issue
    expect(issues[0]!.fingerprint).toBe(issues[1]!.fingerprint);
    for (const i of issues) {
      expect(i.text).not.toContain('홍길동상회');
      expect(i.text).not.toContain('custnm');
    }
  });

  it('ignores normal app log lines and catches Node errors', () => {
    const text = [
      '2026-11-27 10:00:00.123  INFO 1234 --- [main] c.e.App : Started App',
      '2026-11-27 10:00:01.000  WARN 1234 --- [main] c.e.App : slow',
      'TypeError: Cannot read properties of undefined (reading \'id\')',
      '    at handler (C:\\work\\web\\src\\routes\\user.ts:42:15)',
      '    at Layer.handle (C:\\work\\web\\node_modules\\express\\lib\\router\\layer.js:95:5)',
    ].join('\n');
    const issues = parseAll(text, 'app');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: 'app', title: "TypeError: Cannot read properties of undefined (reading 'id')", culprit: 'handler (routes/user.ts:42)' });
  });
});

describe('log sources, tailing, issues API, Claude assist', () => {
  let app: FastifyInstance;
  let dataDir: string;
  let root: string;
  let projectId: string;
  let logs: string;

  beforeAll(async () => {
    dataDir = tempDir('iss');
    root = tempDir('iss-proj');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    resetConfig();
    logs = path.join(root, 'web-api', 'storage', 'logs', 'node01');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(logs, 'project-error.log'), '');
    fs.writeFileSync(path.join(logs, 'project-jdbc.log'), '');
    fs.writeFileSync(path.join(logs, 'project-spring.log'), '');
    fs.mkdirSync(path.join(root, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(root, 'node_modules', 'x', 'debug.log'), '');
    const { buildApp } = await import('../../../app.js');
    app = await buildApp();
    projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: root, name: 'crm' } })).json().id;
  });
  afterAll(async () => {
    (await import('./tailer.js')).stopTailer();
    (await import('../../harness/assist.js')).setAssistRunner(null);
    (await import('../metrics.js')).opsMetrics.stop();
    await app.close();
    (await import('../../../db/index.js')).closeDb();
    rm(dataDir); rm(root);
  });

  const tailer = () => import('./tailer.js');

  it('suggests log files with kinds, skipping node_modules', async () => {
    const r = (await app.inject({ method: 'GET', url: `/api/ops/log-sources/suggest?projectId=${projectId}` })).json();
    expect(r.suggestions.map((s: { rel: string; kind: string }) => [s.rel, s.kind])).toEqual([
      ['web-api/storage/logs/node01/project-error.log', 'error'],
      ['web-api/storage/logs/node01/project-jdbc.log', 'jdbc'],
      ['web-api/storage/logs/node01/project-spring.log', 'app'],
    ]);
  });

  let errSrc: string;
  it('reads only lines written after registration, then groups and counts', async () => {
    const errFile = path.join(logs, 'project-error.log');
    fs.writeFileSync(errFile, '2026/11/24 10:00:00 | Old.java 1 | old error before registration\n');
    const add = await app.inject({ method: 'POST', url: '/api/ops/log-sources', payload: { projectId, path: errFile, kind: 'error' } });
    expect(add.statusCode).toBe(201);
    errSrc = add.json().id;
    expect((await app.inject({ method: 'POST', url: '/api/ops/log-sources', payload: { projectId, path: errFile, kind: 'error' } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/api/ops/log-sources', payload: { projectId, path: 'nope.log', kind: 'error' } })).statusCode).toBe(400);
    await app.inject({ method: 'POST', url: '/api/ops/log-sources', payload: { projectId, path: path.join(logs, 'project-jdbc.log'), kind: 'jdbc' } });

    const t = await tailer();
    fs.appendFileSync(errFile, fx('crm-error.log'));
    fs.appendFileSync(path.join(logs, 'project-jdbc.log'), fx('crm-jdbc.log'));
    await t.pollAll();
    t.flushAll();
    await waitFor(() => true);
    const list = (await app.inject({ method: 'GET', url: `/api/ops/issues?projectId=${projectId}` })).json().issues as { title: string; count: number; kind: string; status: string }[];
    expect(list.find((i) => i.title.includes('old error'))).toBeUndefined();
    expect(list).toHaveLength(5);
    expect(list.find((i) => i.title.startsWith('SQLTransient'))).toMatchObject({ count: 2, kind: 'sql', status: 'open' });
    expect(list.find((i) => i.title.startsWith('PSQLException'))).toMatchObject({ count: 2, kind: 'sql' });
    expect((await app.inject({ method: 'GET', url: `/api/ops/issues?kind=startup` })).json().issues).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: `/api/ops/issues?q=NullPointer` })).json().issues).toHaveLength(1);
    const ov = (await app.inject({ method: 'GET', url: '/api/ops/overview' })).json();
    expect(ov.projects[0].issues.open).toBe(5);
  });

  it('handles rotation and partial lines', async () => {
    const t = await tailer();
    const errFile = path.join(logs, 'project-error.log');
    // logback renamed the file and started a new one (smaller than the old offset)
    fs.writeFileSync(errFile, '2026/11/27 11:00:00 | Pay.java 9 | [ERROR] 정산 실패 batch=7');
    await t.pollAll();
    let list = (await app.inject({ method: 'GET', url: `/api/ops/issues?q=${encodeURIComponent('정산 실패')}` })).json().issues;
    expect(list).toHaveLength(0); // no newline yet: line not complete
    fs.appendFileSync(errFile, '\n');
    await t.pollAll();
    t.flushAll();
    list = (await app.inject({ method: 'GET', url: `/api/ops/issues?q=${encodeURIComponent('정산 실패')}` })).json().issues;
    expect(list).toHaveLength(1);
  });

  it('resolves, regresses on a newer occurrence, ignores', async () => {
    const t = await tailer();
    const npe = (await app.inject({ method: 'GET', url: '/api/ops/issues?q=NullPointer' })).json().issues[0];
    const r = await app.inject({ method: 'PATCH', url: `/api/ops/issues/${npe.id}`, payload: { status: 'resolved' } });
    expect(r.json().issue.status).toBe('resolved');
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds() + 1 > 59 ? 59 : now.getSeconds() + 1)}`;
    fs.appendFileSync(path.join(logs, 'project-error.log'), `${stamp} | MemberController.java 120 | 회원 조회 실패\njava.lang.NullPointerException: Cannot invoke "String.trim()" because "name" is null\n\tat bb.crm.member.service.MemberService.normalize(MemberService.java:210)\n`);
    await t.pollAll();
    t.flushAll();
    const d = (await app.inject({ method: 'GET', url: `/api/ops/issues/${npe.id}` })).json();
    expect(d.issue).toMatchObject({ status: 'open', regressed: true, count: 2 });
    expect(d.events).toHaveLength(2);
    expect(d.hourly).toHaveLength(24);
    const ig = (await app.inject({ method: 'PATCH', url: `/api/ops/issues/${npe.id}`, payload: { status: 'ignored' } })).json();
    expect(ig.issue).toMatchObject({ status: 'ignored', regressed: false });
    expect((await app.inject({ method: 'PATCH', url: '/api/ops/issues/99999', payload: { status: 'open' } })).statusCode).toBe(404);
  });

  it('previews exactly what is sent, masks SQL literals by default, and talks to Claude read-only', async () => {
    const assist = await import('../../harness/assist.js');
    const seen: { prompt: string; readDirs?: string[] }[] = [];
    assist.setAssistRunner(async (prompt, opts) => { seen.push({ prompt, readDirs: opts.readDirs }); return '원인: 컬럼 이름이 다릅니다.\n수정 방향: BizSettingMapper.xml의 PAY_DAY를 확인하세요.'; });
    const sql = (await app.inject({ method: 'GET', url: '/api/ops/issues?q=PSQLException' })).json().issues[0];
    const pv = (await app.inject({ method: 'POST', url: `/api/ops/issues/${sql.id}/preview`, payload: {} })).json();
    expect(pv.context).toContain('UPDATE CRM.BIZ_SETTING');
    expect(pv.context).not.toContain("'BETA'");
    expect(pv.context).toContain('CORP_CD = ?');
    expect(pv.excluded.join(' ')).toContain('SQL의 값');
    expect(pv.readDirs).toEqual([fs.realpathSync.native(root)]);
    const raw = (await app.inject({ method: 'POST', url: `/api/ops/issues/${sql.id}/preview`, payload: { maskLiterals: false } })).json();
    expect(raw.context).toContain("'BETA'");

    const turn = await app.inject({ method: 'POST', url: `/api/ops/issues/${sql.id}/assist`, payload: { message: '왜 실패해?', model: 'haiku' } });
    expect(turn.statusCode).toBe(200);
    expect(turn.json().reply).toContain('컬럼 이름');
    expect(seen[0]!.prompt.startsWith('ISSUE:')).toBe(true);
    expect(seen[0]!.prompt).toContain('CORP_CD = ?');
    expect(seen[0]!.prompt).not.toContain("'BETA'");
    expect(seen[0]!.readDirs).toEqual([fs.realpathSync.native(root)]);
    expect((await app.inject({ method: 'GET', url: `/api/ops/issues/${sql.id}/assist` })).json().messages).toHaveLength(2);
    expect((await app.inject({ method: 'POST', url: `/api/ops/issues/${sql.id}/assist`, payload: { message: 'x', readDirs: ['relative/path'] } })).statusCode).toBe(400);
    await app.inject({ method: 'DELETE', url: `/api/ops/issues/${sql.id}/assist` });
    expect((await app.inject({ method: 'GET', url: `/api/ops/issues/${sql.id}/assist` })).json().messages).toHaveLength(0);
  });

  it('writes a masked prompt file for a new terminal (without opening one here)', async () => {
    const sql = (await app.inject({ method: 'GET', url: '/api/ops/issues?q=PSQLException' })).json().issues[0];
    const r = (await app.inject({ method: 'POST', url: `/api/ops/issues/${sql.id}/terminal`, payload: { open: false } })).json();
    expect(r.file).toBe(`.aioffice/issues/issue-${sql.id}.md`);
    expect(r.prompt).toContain(r.file);
    expect(r.prompt).not.toContain('\n');
    const text = fs.readFileSync(path.join(root, r.file), 'utf-8');
    expect(text).toContain('PSQLException');
    expect(text).not.toContain("'BETA'");
    const { terminalArgs } = await import('../../terminal-service.js');
    expect(terminalArgs({ model: '', extraArgs: [], initialPrompt: 'a\nb' })).toEqual(['a b']);
    expect(terminalArgs({ model: '', extraArgs: [], initialPrompt: 'x', resumeSessionId: '11111111-2222-4333-8444-555555555555' })).toEqual(['--resume', '11111111-2222-4333-8444-555555555555']);
  });

  it('collects errors from dev server output, and cleans up with the project', async () => {
    const { eventBus } = await import('../../../event-bus.js');
    for (const text of ['Exception in thread "main" java.lang.IllegalStateException: boom', '\tat bb.crm.App.main(App.java:10)']) {
      eventBus.emit('devserver:line', { profileId: 'p1', projectId, stream: 'err', text });
    }
    (await tailer()).flushAll();
    const list = (await app.inject({ method: 'GET', url: '/api/ops/issues?q=IllegalState' })).json().issues;
    expect(list).toHaveLength(1);
    expect(list[0].lastSource).toBe('개발 서버 출력');

    expect((await app.inject({ method: 'PATCH', url: `/api/ops/log-sources/${errSrc}`, payload: { enabled: false } })).json().enabled).toBe(false);
    await app.inject({ method: 'DELETE', url: `/api/projects/${projectId}` });
    expect((await app.inject({ method: 'GET', url: '/api/ops/issues' })).json().issues).toEqual([]);
    expect((await app.inject({ method: 'GET', url: '/api/ops/log-sources' })).json().sources).toEqual([]);
  });
});

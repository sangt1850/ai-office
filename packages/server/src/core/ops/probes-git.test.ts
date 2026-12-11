import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../../config.js';
import { tempDir, rm, waitFor } from '../../test-utils.js';
import { parseStatusV2, parseRemote } from './git-status.js';

describe('git status parser', () => {
  it('parses branch, upstream, ahead/behind, staged/unstaged/untracked/conflicts', () => {
    const text = [
      '# branch.oid 1234567890abcdef',
      '# branch.head feature/x',
      '# branch.upstream origin/feature/x',
      '# branch.ab +2 -5',
      '1 M. N... 100644 100644 100644 a b src/a.ts',
      '1 .M N... 100644 100644 100644 a b src/b.ts',
      '1 MM N... 100644 100644 100644 a b src/c.ts',
      '2 R. N... 100644 100644 100644 a b R100 new.ts\told.ts',
      'u UU N... 100644 100644 100644 100644 a b c conflict.ts',
      '? notes.txt',
      '? tmp/', // with --untracked-files=all only a nested repository is still shown as "dir/": not counted
    ].join('\n');
    expect(parseStatusV2(text)).toEqual({ branch: 'feature/x', detached: false, upstream: 'origin/feature/x', ahead: 2, behind: 5, staged: 3, unstaged: 2, untracked: 1, conflicts: 1 });
    expect(parseStatusV2('# branch.oid abc\n# branch.head (detached)\n')).toMatchObject({ branch: null, detached: true, upstream: null });
  });
});

describe('git remote parser', () => {
  it('recognises GitHub, self-hosted GitLab, ssh and drops passwords', () => {
    expect(parseRemote('origin', 'https://sangt1850@github.com/sangt1850/ai-office.git')).toEqual({
      name: 'origin', url: 'https://sangt1850@github.com/sangt1850/ai-office', host: 'github.com', provider: 'github', selfHosted: false,
      path: 'sangt1850/ai-office', user: 'sangt1850', webUrl: 'https://github.com/sangt1850/ai-office',
    });
    expect(parseRemote('origin', 'https://gitlab.example.kr/sb/crm/web-api.git')).toMatchObject({ provider: 'gitlab', selfHosted: true, path: 'sb/crm/web-api', user: null });
    const secret = parseRemote('origin', 'https://me:ghp_SECRETTOKEN@github.com/me/x.git')!;
    expect(JSON.stringify(secret)).not.toContain('SECRETTOKEN');
    expect(secret.user).toBe('me');
    expect(parseRemote('up', 'git@gitlab.com:group/sub/repo.git')).toMatchObject({ provider: 'gitlab', selfHosted: false, path: 'group/sub/repo', user: null, webUrl: 'https://gitlab.com/group/sub/repo' });
    expect(parseRemote('o', 'ssh://git@bitbucket.org/team/app.git')).toMatchObject({ provider: 'bitbucket', path: 'team/app' });
    expect(parseRemote('o', 'C:/repos/bare.git')).toBeNull();
    expect(parseRemote('o', '/srv/git/bare.git')).toBeNull();
  });
});

describe('probes and git API', () => {
  let app: FastifyInstance;
  let dataDir: string;
  let root: string;
  let projectId: string;
  let server: http.Server;
  let port: number;
  let mode: 'up' | 'down500' | 'slow' = 'up';

  beforeAll(async () => {
    dataDir = tempDir('probe');
    root = tempDir('probe-proj');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    resetConfig();
    server = http.createServer((req, res) => {
      if (mode === 'down500') { res.writeHead(500); res.end('oops'); return; }
      const send = () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":"UP"}'); };
      // wide margins: a loaded machine can take a few hundred ms even for the fast reply
      if (mode === 'slow') setTimeout(send, 1500); else send();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as { port: number }).port;
    const { buildApp } = await import('../../app.js');
    app = await buildApp();
    projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: root, name: 'probeproj' } })).json().id;
  });
  afterAll(async () => {
    (await import('./probes.js')).stopProbes();
    (await import('./metrics.js')).opsMetrics.stop();
    server.close();
    await app.close();
    (await import('../../db/index.js')).closeDb();
    rm(dataDir); rm(root);
  });

  it('validates probes (http/https only)', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/ops/probes', payload: { name: 'x', url: 'file:///etc/passwd' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('http');
    expect((await app.inject({ method: 'POST', url: '/api/ops/probes', payload: { name: 'x', url: 'http://a', intervalSec: 1 } })).statusCode).toBe(400);
  });

  it('checks up, slow, keyword, down (alert after the state turns), recovery, uptime', async () => {
    const { opsMetrics } = await import('./metrics.js');
    const created = await app.inject({ method: 'POST', url: '/api/ops/probes', payload: { projectId, name: 'api', url: `http://127.0.0.1:${port}/actuator/health`, keyword: '"UP"', intervalSec: 3600, slowMs: 1000 } });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    await waitFor(() => (opsMetrics as unknown as { alerts: Map<string, unknown> }) !== null);
    let v = (await app.inject({ method: 'POST', url: `/api/ops/probes/${id}/check` })).json();
    expect(v.state).toBe('up');
    expect(v.last).toMatchObject({ ok: true, status: 200 });

    mode = 'slow';
    v = (await app.inject({ method: 'POST', url: `/api/ops/probes/${id}/check` })).json();
    expect(v.state).toBe('slow');

    mode = 'down500';
    v = (await app.inject({ method: 'POST', url: `/api/ops/probes/${id}/check` })).json();
    expect(v.state).toBe('slow'); // one failure is not enough
    v = (await app.inject({ method: 'POST', url: `/api/ops/probes/${id}/check` })).json();
    expect(v.state).toBe('down');
    expect(v.last.error).toContain('500');
    expect(opsMetrics.activeAlerts().some((a) => a.key === `ext:probe:${id}` && a.message.includes('api'))).toBe(true);
    // Saving host alert rules must not clear health check alerts
    opsMetrics.saveRules({});
    expect(opsMetrics.activeAlerts().some((a) => a.key === `ext:probe:${id}`)).toBe(true);

    mode = 'up';
    v = (await app.inject({ method: 'POST', url: `/api/ops/probes/${id}/check` })).json();
    expect(v.state).toBe('up');
    expect(opsMetrics.activeAlerts().some((a) => a.key === `ext:probe:${id}`)).toBe(false);
    expect(v.uptime24h).toBeGreaterThan(0);
    expect(v.uptime24h).toBeLessThan(100);
    expect(v.recent.length).toBeGreaterThanOrEqual(6);

    // keyword missing
    const kw = (await app.inject({ method: 'POST', url: '/api/ops/probes', payload: { name: 'kw', url: `http://127.0.0.1:${port}/`, keyword: 'NOPE', intervalSec: 3600 } })).json();
    const k = (await app.inject({ method: 'POST', url: `/api/ops/probes/${kw.id}/check` })).json();
    expect(k.last.error).toContain('NOPE');
    // connection refused
    const dead = (await app.inject({ method: 'POST', url: '/api/ops/probes', payload: { name: 'dead', url: 'http://127.0.0.1:1/', intervalSec: 3600, timeoutMs: 2000 } })).json();
    const d = (await app.inject({ method: 'POST', url: `/api/ops/probes/${dead.id}/check` })).json();
    expect(d.state).toBe('down');

    // pause via update; delete
    const paused = (await app.inject({ method: 'PUT', url: `/api/ops/probes/${dead.id}`, payload: { name: 'dead', url: 'http://127.0.0.1:1/', enabled: false } })).json();
    expect(paused.state).toBe('paused');
    expect(opsMetrics.activeAlerts().some((a) => a.key === `ext:probe:${dead.id}`)).toBe(false);
    expect((await app.inject({ method: 'DELETE', url: `/api/ops/probes/${kw.id}` })).statusCode).toBe(204);
    const ov = (await app.inject({ method: 'GET', url: '/api/ops/overview' })).json();
    expect(ov.projects[0].probes).toEqual({ total: 1, down: 0, up: 1 });
  }, 30_000);

  it('suggests Actuator health URLs from run profiles', async () => {
    fs.writeFileSync(path.join(root, 'pom.xml'), '<dependency><artifactId>spring-boot-starter-actuator</artifactId></dependency>');
    await app.inject({ method: 'POST', url: '/api/ops/devservers', payload: { projectId, name: 'svc', cwd: '.', command: 'x', port: 6301 } });
    const r = (await app.inject({ method: 'GET', url: '/api/ops/probes' })).json();
    expect(r.suggestions).toContainEqual({ projectId, name: 'svc', url: 'http://127.0.0.1:6301/actuator/health', keyword: '"UP"' });
  }, 20_000); // slow under full-suite load

  it('reports git status for the root and nested repos, and fetch is limited to known repos', async () => {
    const g = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    g(root, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(root, 'a.txt'), '1');
    g(root, 'add', 'a.txt');
    g(root, 'commit', '-q', '-m', '첫 커밋');
    fs.writeFileSync(path.join(root, 'a.txt'), '2');
    fs.writeFileSync(path.join(root, 'new.txt'), 'n'); // untracked: new.txt, pom.xml (earlier test); web-api/ is a repository of its own and not counted
    const sub = path.join(root, 'web-api');
    fs.mkdirSync(sub);
    g(sub, 'init', '-q', '-b', 'develop');

    const r = (await app.inject({ method: 'GET', url: '/api/ops/git?refresh=1' })).json();
    const rootRepo = r.repos.find((x: { rel: string }) => x.rel === '');
    expect(rootRepo).toMatchObject({ projectName: 'probeproj', branch: 'main', unstaged: 1, untracked: 2, upstream: null, error: null });
    expect(rootRepo.lastCommit.subject).toBe('첫 커밋');
    const subRepo = r.repos.find((x: { rel: string }) => x.rel === 'web-api');
    expect(subRepo).toMatchObject({ branch: 'develop', lastCommit: null, remote: null });
    g(root, 'config', 'user.email', 'local@example.com');
    g(root, 'remote', 'add', 'origin', 'https://someone@gitlab.example.kr/team/probeproj.git');
    const r2 = (await app.inject({ method: 'GET', url: '/api/ops/git?refresh=1' })).json();
    const root2 = r2.repos.find((x: { rel: string }) => x.rel === '');
    expect(root2.remote).toMatchObject({ provider: 'gitlab', selfHosted: true, user: 'someone', path: 'team/probeproj' });
    expect(root2.identity).toMatchObject({ email: 'local@example.com', scope: 'local' });
    g(root, 'remote', 'remove', 'origin');

    const ov = (await app.inject({ method: 'GET', url: '/api/ops/overview' })).json();
    expect(ov.projects[0].git).toMatchObject({ repos: 2, dirty: 1, branch: 'main' });

    expect((await app.inject({ method: 'POST', url: '/api/ops/git/fetch', payload: { path: dataDir } })).statusCode).toBe(404);
    // No remote configured: fetch --all succeeds with nothing to do
    const f = await app.inject({ method: 'POST', url: '/api/ops/git/fetch', payload: { path: root } });
    expect(f.statusCode).toBe(200);
    expect(f.json().repo.branch).toBe('main');
  }, 30_000);
});

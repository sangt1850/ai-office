import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../../config.js';
import { tempDir, rm, FIXTURES, waitFor } from '../../test-utils.js';
import { parseNetstat, parseProcNetTcp, parseSs } from '../../platform/ports.js';

const fx = (n: string) => fs.readFileSync(path.join(FIXTURES, 'ops', n), 'utf-8');
const FAKE = path.join(FIXTURES, 'ops', 'fake-devserver.mjs');

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

describe('port parsers', () => {
  it('parses ss -ltnpH (IPv4, IPv6, interface suffix, several pids, no pid)', () => {
    expect(parseSs(fx('ss.txt'))).toEqual([
      { port: 53, address: '127.0.0.53', pid: 600 },
      { port: 4000, address: '0.0.0.0', pid: 1201 },
      { port: 5173, address: '::', pid: 1300 },
      { port: 5173, address: '::', pid: 1301 },
      { port: 6301, address: '*', pid: 0 },
    ]);
  });
  it('parses netstat -ano listening rows only', () => {
    expect(parseNetstat(fx('netstat.txt'))).toEqual([
      { port: 135, address: '0.0.0.0', pid: 1148 },
      { port: 4000, address: '127.0.0.1', pid: 5532 },
      { port: 5173, address: '::1', pid: 9001 },
      { port: 6301, address: '::', pid: 7788 },
    ]);
  });
  it('parses /proc/net/tcp listening sockets', () => {
    expect(parseProcNetTcp(fx('proc-net-tcp.txt'))).toEqual([{ port: 4000, address: '127.0.0.1', inode: '34567' }]);
  });
});

describe('dev servers and ports', () => {
  let app: FastifyInstance;
  let dataDir: string;
  let root: string;
  let projectId: string;
  let port: number;
  const node = JSON.stringify(process.execPath);

  beforeAll(async () => {
    dataDir = tempDir('dev');
    root = tempDir('dev-proj');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    resetConfig();
    const { buildApp } = await import('../../app.js');
    app = await buildApp();
    projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: root, name: 'devproj' } })).json().id;
    port = await freePort();
  });
  afterAll(async () => {
    (await import('./devserver.js')).stopAll();
    (await import('./metrics.js')).opsMetrics.stop();
    await new Promise((r) => setTimeout(r, 500));
    await app.close();
    (await import('../../db/index.js')).closeDb();
    rm(dataDir); rm(root);
  });

  it('suggests run commands from Maven, Gradle and Node projects', async () => {
    const api = path.join(root, 'web-api');
    fs.mkdirSync(path.join(api, 'src', 'main', 'resources'), { recursive: true });
    fs.writeFileSync(path.join(api, 'pom.xml'), '<project/>');
    fs.writeFileSync(path.join(api, 'mvnw'), '');
    fs.writeFileSync(path.join(api, 'src', 'main', 'resources', 'application.yml'), 'spring:\n  application:\n    name: crm\n');
    fs.writeFileSync(path.join(api, 'src', 'main', 'resources', 'application-local.yml'), 'server:\n  port: 6301\n  servlet:\n    context-path: /\n');
    const kt = path.join(root, 'api');
    fs.mkdirSync(path.join(kt, 'src', 'main', 'resources'), { recursive: true });
    fs.writeFileSync(path.join(kt, 'build.gradle.kts'), '');
    fs.writeFileSync(path.join(kt, 'src', 'main', 'resources', 'application.yaml'), 'server:\n  port: ${PORT:8081}\n');
    const web = path.join(root, 'web');
    fs.mkdirSync(web);
    fs.writeFileSync(path.join(web, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' }, devDependencies: { vite: '^6' } }));
    fs.writeFileSync(path.join(root, 'pnpm-lock.yaml'), '');

    const r = (await app.inject({ method: 'GET', url: `/api/ops/devservers/suggest?projectId=${projectId}` })).json();
    const by = Object.fromEntries(r.suggestions.map((s: { name: string }) => [s.name, s]));
    expect(by['web-api']).toMatchObject({ stack: 'maven', port: 6301 });
    expect(by['web-api'].command).toMatch(/mvnw(\.cmd)? spring-boot:run -Dspring-boot\.run\.profiles=local$/);
    expect(by['api']).toMatchObject({ stack: 'gradle', port: 8081, command: 'gradle bootRun' });
    expect(by['web']).toMatchObject({ stack: 'node', port: 5173, command: 'pnpm dev' });
  });

  it('validates profiles', async () => {
    const bad = await app.inject({ method: 'POST', url: '/api/ops/devservers', payload: { projectId, name: 'x', cwd: 'nope-folder', command: 'x' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain('폴더가 없습니다');
    expect((await app.inject({ method: 'POST', url: '/api/ops/devservers', payload: { projectId, name: '', cwd: '.', command: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/ops/devservers', payload: { projectId, name: 'x', cwd: '.', command: 'x', env: { 'BAD-KEY': '1' } } })).statusCode).toBe(400);
  });

  let id: string;
  it('starts a server, sees its port, streams output, and attributes the port to the project', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/ops/devservers', payload: {
      projectId, name: 'fake', cwd: '.', command: `${node} ${JSON.stringify(FAKE)} ${port}`, port, env: { FAKE_FLAG: '1' },
    } });
    expect(created.statusCode).toBe(201);
    id = created.json().id;
    expect(created.json().cwd).toBe(path.resolve(root));
    const st = (await app.inject({ method: 'POST', url: `/api/ops/devservers/${id}/start` })).json();
    expect(['starting', 'running']).toContain(st.status.state);
    await waitFor(() => false, 0).catch(() => {});
    const { status } = await import('./devserver.js');
    await waitFor(() => status(id).state === 'running', 20_000, 200);
    const out = (await app.inject({ method: 'GET', url: `/api/ops/devservers/${id}/output` })).json();
    const text = out.lines.map((l: { text: string }) => l.text).join('\n');
    expect(text).toContain(`listening on ${port}`);
    expect(text).toContain('한글 출력');
    const later = (await app.inject({ method: 'GET', url: `/api/ops/devservers/${id}/output?after=${out.seq}` })).json();
    expect(later.lines).toEqual([]);

    const ports = (await app.inject({ method: 'GET', url: '/api/ops/ports' })).json().ports as { port: number; owner: { kind: string; projectName: string } | null; protectedReason: string | null }[];
    const mine = ports.find((p) => p.port === port)!;
    expect(mine.owner).toMatchObject({ kind: 'devserver', projectName: 'devproj' });
    expect(mine.protectedReason).toBeNull();
    const ov = (await app.inject({ method: 'GET', url: '/api/ops/overview' })).json();
    expect(ov.projects[0].devservers).toEqual({ total: 1, running: 1, crashed: 0 });
  }, 40_000);

  it('refuses a second server on the same port and names the owner', async () => {
    const second = (await app.inject({ method: 'POST', url: '/api/ops/devservers', payload: { projectId, name: 'dup', cwd: '.', command: `${node} ${JSON.stringify(FAKE)} ${port}`, port } })).json();
    const r = await app.inject({ method: 'POST', url: `/api/ops/devservers/${second.id}/start` });
    expect(r.statusCode).toBe(409);
    expect(r.json().conflict).toMatchObject({ port });
    expect(r.json().conflict.pid).toBeGreaterThan(0);
    await app.inject({ method: 'DELETE', url: `/api/ops/devservers/${second.id}` });
  }, 30_000);

  it('stops from the ports screen with PID check, and protects the app itself', async () => {
    const ports = (await app.inject({ method: 'GET', url: '/api/ops/ports' })).json().ports as { port: number; pid: number }[];
    const row = ports.find((p) => p.port === port)!;
    expect((await app.inject({ method: 'POST', url: '/api/ops/ports/kill', payload: { port, pid: row.pid + 99999 } })).statusCode).toBe(409);
    const k = await app.inject({ method: 'POST', url: '/api/ops/ports/kill', payload: { port, pid: row.pid } });
    expect(k.statusCode).toBe(200);
    expect(k.json().stopped).toBe(true);
    const { status } = await import('./devserver.js');
    await waitFor(() => status(id).state !== 'running', 10_000, 100);
    expect(['crashed', 'exited']).toContain(status(id).state);

    const { protectedPids } = await import('./ports.js');
    const prot = protectedPids([{ pid: process.pid, ppid: process.ppid, name: 'node', cmd: 'node', cpuMs: 0, rss: 0, cpu: 0, owner: null }]);
    expect(prot.get(process.pid)).toBe('AI Office 서버 자신');
    expect(prot.get(process.ppid)).toContain('상위');
  }, 30_000);

  it('restarts, stops, records a crash, and deletes with the project', async () => {
    const { status } = await import('./devserver.js');
    await app.inject({ method: 'POST', url: `/api/ops/devservers/${id}/restart` });
    await waitFor(() => status(id).state === 'running', 20_000, 200);
    const stopped = (await app.inject({ method: 'POST', url: `/api/ops/devservers/${id}/stop` })).json();
    expect(stopped.status.state).toBe('stopped');

    const crash = (await app.inject({ method: 'POST', url: '/api/ops/devservers', payload: { projectId, name: 'crash', cwd: '.', command: `${node} ${JSON.stringify(FAKE)} 1 crash` } })).json();
    await app.inject({ method: 'POST', url: `/api/ops/devservers/${crash.id}/start` });
    await waitFor(() => status(crash.id).state === 'crashed', 10_000, 100);
    expect(status(crash.id).exitCode).toBe(3);
    const out = (await app.inject({ method: 'GET', url: `/api/ops/devservers/${crash.id}/output` })).json();
    expect(out.lines.some((l: { stream: string; text: string }) => l.stream === 'err' && l.text.includes('IllegalStateException'))).toBe(true);

    await app.inject({ method: 'DELETE', url: `/api/projects/${projectId}` });
    await waitFor(() => true);
    expect((await app.inject({ method: 'GET', url: '/api/ops/devservers' })).json().profiles).toEqual([]);
  }, 40_000);
});

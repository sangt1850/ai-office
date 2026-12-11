import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';

const REMOTE = '192.168.0.20';

describe('auth helpers', async () => {
  const a = await import('../core/auth.js');
  it('matches IPs against CIDR rules (IPv4, mapped IPv6, IPv6)', () => {
    expect(a.ipAllowed('10.0.0.5', [])).toBe(true);
    expect(a.ipAllowed('192.168.0.20', ['192.168.0.0/24'])).toBe(true);
    expect(a.ipAllowed('::ffff:192.168.0.20', ['192.168.0.0/24'])).toBe(true);
    expect(a.ipAllowed('192.168.1.20', ['192.168.0.0/24'])).toBe(false);
    expect(a.ipAllowed('100.64.1.2', ['100.64.0.0/10', '10.0.0.1'])).toBe(true);
    expect(a.ipAllowed('fd00::5', ['fd00::/8'])).toBe(true);
    expect(a.parseIpRule('300.1.1.1')).toBeNull();
    expect(a.parseIpRule('10.0.0.0/33')).toBeNull();
  });
  it('recognises loopback addresses', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '127.1.2.3']) expect(a.isLoopback(ip)).toBe(true);
    expect(a.isLoopback('192.168.0.1')).toBe(false);
  });
  it('only trusts X-Forwarded-For when behind a proxy and the peer is loopback', () => {
    const settings = { allowedIps: [], requireLocalLogin: false, behindProxy: true, sessionDays: 7 };
    const viaProxy = a.clientContext({ socketIp: '127.0.0.1', headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.9', 'x-forwarded-proto': 'https' } }, settings);
    expect(viaProxy).toEqual({ ip: '203.0.113.9', local: false, viaProxy: true, https: true });
    const direct = a.clientContext({ socketIp: '127.0.0.1', headers: {} }, settings);
    expect(direct.local).toBe(true);
    const spoof = a.clientContext({ socketIp: REMOTE, headers: { 'x-forwarded-for': '127.0.0.1' } }, settings);
    expect(spoof).toMatchObject({ ip: REMOTE, local: false });
    const noProxy = a.clientContext({ socketIp: '127.0.0.1', headers: { 'x-forwarded-for': '203.0.113.9' } }, { ...settings, behindProxy: false });
    expect(noProxy.local).toBe(true);
  });
  it('allows WebSocket origins from the same host or our own UI ports on loopback only', () => {
    const ports = [4000, 5173];
    expect(a.originAllowed(undefined, 'x', ports)).toBe(true);
    expect(a.originAllowed('http://mini.local:4000', 'mini.local:4000', ports)).toBe(true);
    expect(a.originAllowed('http://localhost:5173', '127.0.0.1:4000', ports)).toBe(true);
    expect(a.originAllowed('http://127.0.0.1:4000', '127.0.0.1:4000', ports)).toBe(true);
    expect(a.originAllowed('http://[::1]:5173', '127.0.0.1:4000', ports)).toBe(true);
    // Another local web page (other port) must not reach the terminals
    expect(a.originAllowed('http://localhost:3000', '127.0.0.1:4000', ports)).toBe(false);
    expect(a.originAllowed('http://127.0.0.1:8080', '127.0.0.1:4000', ports)).toBe(false);
    expect(a.originAllowed('http://localhost', '127.0.0.1:4000', ports)).toBe(false);
    expect(a.originAllowed('https://evil.example', 'mini.local:4000', ports)).toBe(false);
    expect(a.originAllowed('not a url', 'x', ports)).toBe(false);
    expect(a.loopbackUiOrigin('http://localhost:5190', [4110, 5190])).toBe(true);
    expect(a.loopbackUiOrigin('http://localhost:5173', [4110, 5190])).toBe(false);
  });
});

describe('auth API', () => {
  let app: FastifyInstance;
  let dataDir: string;
  let auth: typeof import('../core/auth.js');

  beforeAll(async () => {
    dataDir = tempDir('auth');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    resetConfig();
    const { buildApp } = await import('../app.js');
    app = await buildApp();
    auth = await import('../core/auth.js');
  });
  afterAll(async () => {
    await app.close();
    (await import('../db/index.js')).closeDb();
    rm(dataDir);
  });
  beforeEach(() => auth.resetLoginThrottle());

  const remote = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, extra: Record<string, unknown> = {}) =>
    app.inject({ method, url, remoteAddress: REMOTE, ...extra });

  it('local requests work without login; remote ones are refused until logged in', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/projects' })).statusCode).toBe(200);
    expect((await remote('GET', '/api/projects')).statusCode).toBe(401);
    const st = (await remote('GET', '/api/auth/status')).json();
    expect(st).toMatchObject({ authenticated: false, local: false, adminConfigured: false });
    expect((await remote('POST', '/api/auth/login', { payload: { username: 'x', password: 'y' } })).statusCode).toBe(409);
  });

  it('creates the admin locally, logs in remotely, and uses the session cookie', async () => {
    const bad = await app.inject({ method: 'PUT', url: '/api/auth/admin', payload: { username: 'ad', password: 'short' } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: 'PUT', url: '/api/auth/admin', payload: { username: 'admin', password: 'correct-horse' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().admin.username).toBe('admin');

    const wrong = await remote('POST', '/api/auth/login', { payload: { username: 'admin', password: 'nope-nope' } });
    expect(wrong.statusCode).toBe(401);
    const login = await remote('POST', '/api/auth/login', { payload: { username: 'admin', password: 'correct-horse' } });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers['set-cookie']);
    expect(cookie).toMatch(/aio_session=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict/);
    const token = /aio_session=([0-9a-f]+)/.exec(cookie)![1]!;

    const withCookie = { headers: { cookie: `aio_session=${token}` } };
    expect((await remote('GET', '/api/projects', withCookie)).statusCode).toBe(200);
    expect((await remote('GET', '/api/auth/status', withCookie)).json()).toMatchObject({ authenticated: true, username: 'admin' });
    // Remote password change needs the current password
    expect((await remote('PUT', '/api/auth/admin', { ...withCookie, payload: { username: 'admin', password: 'another-pass' } })).statusCode).toBe(403);

    await remote('POST', '/api/auth/logout', withCookie);
    expect((await remote('GET', '/api/projects', withCookie)).statusCode).toBe(401);
  });

  it('still accepts the Bearer token from config', async () => {
    const token = fs.readFileSync(path.join(dataDir, 'config.yaml'), 'utf-8').match(/token: (\w+)/)![1];
    expect((await remote('GET', '/api/projects', { headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
  });

  it('locks an IP after 5 failed logins', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await remote('POST', '/api/auth/login', { payload: { username: 'admin', password: 'wrong-pass' } })).statusCode).toBe(401);
    }
    const locked = await remote('POST', '/api/auth/login', { payload: { username: 'admin', password: 'correct-horse' } });
    expect(locked.statusCode).toBe(429);
    // Other IPs are not affected
    const other = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.168.0.21', payload: { username: 'admin', password: 'correct-horse' } });
    expect(other.statusCode).toBe(200);
    const events = (await app.inject({ method: 'GET', url: '/api/auth/settings' })).json().events as { kind: string }[];
    expect(events.filter((e) => e.kind === 'login-failed').length).toBeGreaterThanOrEqual(5);
  });

  it('enforces allowed IPs, even on the login route, and refuses a list that cuts off the caller', async () => {
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '10.9.9.9', payload: { username: 'admin', password: 'correct-horse' } });
    const cookie = { cookie: `aio_session=${/aio_session=([0-9a-f]+)/.exec(String(login.headers['set-cookie']))![1]}` };
    const cutOff = await app.inject({ method: 'PUT', url: '/api/auth/settings', remoteAddress: '10.9.9.9', headers: cookie, payload: { allowedIps: ['192.168.0.0/24'] } });
    expect(cutOff.statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/auth/settings', payload: { allowedIps: ['nope'] } })).statusCode).toBe(400);

    expect((await app.inject({ method: 'PUT', url: '/api/auth/settings', payload: { allowedIps: ['192.168.0.0/24'] } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/auth/status', remoteAddress: '10.9.9.9' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '10.9.9.9', payload: { username: 'admin', password: 'correct-horse' } })).statusCode).toBe(403);
    expect((await remote('GET', '/api/auth/status')).statusCode).toBe(200);
    // Local access is never blocked by the list
    expect((await app.inject({ method: 'GET', url: '/api/projects' })).statusCode).toBe(200);
    await app.inject({ method: 'PUT', url: '/api/auth/settings', payload: { allowedIps: [] } });
  });

  it('can require login for local access too, and behind a proxy local exemption is off', async () => {
    expect((await app.inject({ method: 'PUT', url: '/api/auth/settings', payload: { requireLocalLogin: true } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/projects' })).statusCode).toBe(401);
    // Hooks from this machine still report
    expect((await app.inject({ method: 'POST', url: '/api/hooks/Stop', payload: { terminalId: 'none', payload: { hook_event_name: 'Stop' } } })).statusCode).not.toBe(401);
    await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'correct-horse' } });
    auth.saveAuthSettings({ requireLocalLogin: false, behindProxy: true });
    const proxied = await app.inject({ method: 'GET', url: '/api/projects', headers: { 'x-forwarded-for': '203.0.113.5' } });
    expect(proxied.statusCode).toBe(401);
    const proxiedHook = await app.inject({ method: 'POST', url: '/api/hooks/Stop', headers: { 'x-forwarded-for': '203.0.113.5' }, payload: {} });
    expect(proxiedHook.statusCode).toBe(403);
    auth.saveAuthSettings({ behindProxy: false });
  });

  it('switches the saved mode and reports that a restart is needed', async () => {
    const on = (await app.inject({ method: 'POST', url: '/api/auth/mode', payload: { remote: true } })).json();
    expect(on.mode).toMatchObject({ remoteSaved: true, remoteRunning: false, restartRequired: true, savedHost: '0.0.0.0' });
    expect(fs.readFileSync(path.join(dataDir, 'config.yaml'), 'utf-8')).toMatch(/host: 0\.0\.0\.0/);
    const off = (await app.inject({ method: 'POST', url: '/api/auth/mode', payload: { remote: false } })).json();
    expect(off.mode).toMatchObject({ remoteSaved: false, restartRequired: false });
  });

  it('signs out other sessions but keeps the caller', async () => {
    const a1 = await remote('POST', '/api/auth/login', { payload: { username: 'admin', password: 'correct-horse' } });
    const a2 = await remote('POST', '/api/auth/login', { payload: { username: 'admin', password: 'correct-horse' } });
    const t1 = `aio_session=${/aio_session=([0-9a-f]+)/.exec(String(a1.headers['set-cookie']))![1]}`;
    const t2 = `aio_session=${/aio_session=([0-9a-f]+)/.exec(String(a2.headers['set-cookie']))![1]}`;
    expect((await remote('DELETE', '/api/auth/sessions', { headers: { cookie: t1 } })).statusCode).toBe(200);
    expect((await remote('GET', '/api/projects', { headers: { cookie: t1 } })).statusCode).toBe(200);
    expect((await remote('GET', '/api/projects', { headers: { cookie: t2 } })).statusCode).toBe(401);
  });

  it('rejects a WebSocket upgrade from a foreign origin', async () => {
    const r = await app.inject({ method: 'GET', url: '/ws', headers: { origin: 'https://evil.example', host: '127.0.0.1:4000' } });
    expect(r.statusCode).toBe(403);
    const remoteWs = await remote('GET', '/ws');
    expect(remoteWs.statusCode).toBe(401);
  });

  it('admin reset removes the account and sessions', async () => {
    auth.resetAdmin();
    expect((await app.inject({ method: 'GET', url: '/api/auth/status' })).json().adminConfigured).toBe(false);
  });
});

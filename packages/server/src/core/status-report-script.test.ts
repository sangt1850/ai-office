import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { readFixture } from '../test-utils.js';

const SCRIPT = path.resolve(import.meta.dirname, '..', '..', 'hook-library', 'status-report.mjs');

function runScript(env: Record<string, string>, stdin: string): Promise<{ code: number | null; stdout: string; ms: number }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AIOFFICE_'))) as Record<string, string>;
    const p = spawn(process.execPath, [SCRIPT, 'aioffice:status-report'], { env: { ...base, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    p.stdout.on('data', (d) => { stdout += String(d); });
    p.on('close', (code) => resolve({ code, stdout, ms: Date.now() - start }));
    p.stdin.end(stdin);
  });
}

let server: http.Server | null = null;
afterEach(() => { server?.close(); server = null; });

function startServer(handler: (body: string, url: string) => void, delayMs = 0): Promise<string> {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => { body += String(d); });
      req.on('end', () => {
        handler(body, req.url ?? '');
        setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); }, delayMs);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`));
  });
}

describe('hook-library/status-report.mjs', () => {
  const stop = JSON.stringify(readFixture('hooks/Stop.json'));

  it('posts the payload with terminal and project ids, prints nothing, exits 0', async () => {
    const got: Array<{ body: string; url: string }> = [];
    const url = await startServer((body, u) => got.push({ body, url: u }));
    const r = await runScript({ AIOFFICE_URL: url, AIOFFICE_TERMINAL_ID: 'term-1', AIOFFICE_PROJECT_ID: 'proj-1' }, stop);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('');
    expect(got).toHaveLength(1);
    expect(got[0]!.url).toBe('/api/hooks/Stop');
    const body = JSON.parse(got[0]!.body);
    expect(body.terminalId).toBe('term-1');
    expect(body.projectId).toBe('proj-1');
    expect(body.payload.hook_event_name).toBe('Stop');
  });

  it('does nothing outside AI Office (no env)', async () => {
    let called = false;
    await startServer(() => { called = true; });
    const r = await runScript({}, stop);
    expect(r.code).toBe(0);
    expect(called).toBe(false);
    expect(r.ms).toBeLessThan(5000);
  });

  it('exits 0 quickly when the server is down', async () => {
    const r = await runScript({ AIOFFICE_URL: 'http://127.0.0.1:1', AIOFFICE_TERMINAL_ID: 't' }, stop);
    expect(r.code).toBe(0);
    expect(r.ms).toBeLessThan(6000);
  });

  it('gives up after ~2s when the server hangs', async () => {
    const url = await startServer(() => {}, 10000);
    const r = await runScript({ AIOFFICE_URL: url, AIOFFICE_TERMINAL_ID: 't' }, stop);
    expect(r.code).toBe(0);
    expect(r.ms).toBeLessThan(6000);
  }, 10000);

  it('exits 0 on malformed stdin', async () => {
    let called = false;
    const url = await startServer(() => { called = true; });
    const r = await runScript({ AIOFFICE_URL: url, AIOFFICE_TERMINAL_ID: 't' }, '{not json');
    expect(r.code).toBe(0);
    expect(called).toBe(false);
  });
});

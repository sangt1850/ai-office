import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';

describe('static web UI', () => {
  let app: FastifyInstance;
  let dataDir: string;
  let web: string;

  beforeAll(async () => {
    dataDir = tempDir('static');
    web = tempDir('static-web');
    fs.mkdirSync(path.join(web, 'assets'));
    fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><div id="root"></div>');
    fs.writeFileSync(path.join(web, 'assets', 'app-abc.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dataDir, 'secret.txt'), 'nope');
    fs.writeFileSync(path.join(dataDir, 'config.yaml'), `server:\n  webDir: ${JSON.stringify(web)}\n`);
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    resetConfig();
    const { buildApp } = await import('../app.js');
    app = await buildApp();
  });
  afterAll(async () => {
    await app.close();
    (await import('../db/index.js')).closeDb();
    rm(dataDir); rm(web);
  });

  it('serves index.html, assets, and SPA fallback; keeps API 404s as JSON', async () => {
    const index = await app.inject({ method: 'GET', url: '/' });
    expect(index.statusCode).toBe(200);
    expect(index.headers['content-type']).toContain('text/html');
    expect(index.headers['cache-control']).toBe('no-cache');
    const asset = await app.inject({ method: 'GET', url: '/assets/app-abc.js' });
    expect(asset.body).toBe('console.log(1)');
    expect(asset.headers['cache-control']).toContain('immutable');
    expect((await app.inject({ method: 'GET', url: '/settings/security' })).body).toContain('id="root"');
    expect((await app.inject({ method: 'GET', url: '/missing.js' })).statusCode).toBe(404);
    const api404 = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(api404.statusCode).toBe(404);
    expect(api404.json()).toEqual({ error: 'Not found' });
  });

  it('does not escape the web folder', async () => {
    for (const url of ['/../secret.txt', '/..%2f..%2fsecret.txt', '/%2e%2e/secret.txt']) {
      const r = await app.inject({ method: 'GET', url });
      expect(r.body).not.toBe('nope');
    }
  });

  it('serves the page to remote visitors (login screen) but not the API', async () => {
    expect((await app.inject({ method: 'GET', url: '/', remoteAddress: '192.168.0.9' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/projects', remoteAddress: '192.168.0.9' })).statusCode).toBe(401);
  });
});

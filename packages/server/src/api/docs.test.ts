import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';

describe('project docs API', () => {
  let app: FastifyInstance;
  let dataDir: string;
  let proj: string;
  let outside: string;
  let projectId: string;

  beforeAll(async () => {
    dataDir = tempDir('docs-data');
    proj = tempDir('docs-proj');
    outside = tempDir('docs-outside');
    const w = (rel: string, body: string | Buffer) => {
      fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true });
      fs.writeFileSync(path.join(proj, rel), body);
    };
    w('README.md', '# Hello');
    w('docs/guide.md', '# Guide\n![a](img/a.png)');
    w('docs/img/a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    w('docs/spec.pdf', '%PDF-1.4');
    w('docs/notes.txt', 'plain');
    w('docs/code.ts', 'export {}');
    w('docs/node_modules/x.md', 'skip');
    w('docs/.hidden/y.md', 'skip');
    w('be/docs/api.md', '# API');
    w('be/src/deep/docs/no.md', 'too deep for discovery');
    w('assets/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    w('.env.md', 'secret-ish');
    fs.writeFileSync(path.join(outside, 'secret.md'), 'nope');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    resetConfig();
    const { buildApp } = await import('../app.js');
    app = await buildApp();
    const res = await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: proj, name: 'docs' } });
    projectId = (res.json() as { id: string }).id;
  });
  afterAll(async () => {
    await app.close();
    (await import('../db/index.js')).closeDb();
    rm(dataDir); rm(proj); rm(outside);
  });

  it('lists root markdown and docs folders (root and one level down)', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/docs` });
    expect(res.statusCode).toBe(200);
    const files = (res.json() as { files: Array<{ path: string; kind: string }> }).files;
    expect(files.map((f) => f.path)).toEqual([
      'README.md', 'be/docs/api.md', 'docs/guide.md', 'docs/img/a.png', 'docs/notes.txt', 'docs/spec.pdf',
    ]);
    expect(files.find((f) => f.path === 'docs/spec.pdf')?.kind).toBe('pdf');
    expect(files.find((f) => f.path === 'docs/img/a.png')?.kind).toBe('image');
  });

  it('serves raw files with content type', async () => {
    const md = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/docs/raw?path=docs/guide.md` });
    expect(md.statusCode).toBe(200);
    expect(md.headers['content-type']).toContain('text/markdown');
    expect(md.body).toContain('# Guide');
    const pdf = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/docs/raw?path=docs%2Fspec.pdf` });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    // markdown may reference images outside docs/
    const svg = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/docs/raw?path=assets/logo.svg` });
    expect(svg.statusCode).toBe(200);
    expect(svg.headers['content-security-policy']).toContain('sandbox');
  });

  it('refuses paths outside the project, hidden folders and other file types', async () => {
    const get = (p: string) => app.inject({ method: 'GET', url: `/api/projects/${projectId}/docs/raw?path=${encodeURIComponent(p)}` });
    const rel = path.relative(proj, path.join(outside, 'secret.md')).split(path.sep).join('/');
    expect((await get(rel)).statusCode).toBe(400);
    expect((await get(path.join(outside, 'secret.md'))).statusCode).toBe(400);
    expect((await get('docs/.hidden/y.md')).statusCode).toBe(403);
    expect((await get('docs/code.ts')).statusCode).toBe(415);
    expect((await get('docs/missing.md')).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/projects/nope/docs' })).statusCode).toBe(404);
  });
});

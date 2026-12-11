import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../../config.js';
import { tempDir, rm } from '../../test-utils.js';
import { parseChangesZ, parseNameStatusZ, safeRel } from './git-ops.js';

const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const g = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf-8' });
const identity = (cwd: string) => { g(cwd, 'config', 'user.name', 'tester'); g(cwd, 'config', 'user.email', 'tester@example.com'); };

describe('git-ops parsers', () => {
  it('parses porcelain v2 -z with renames, conflicts, untracked and spaces', () => {
    const z = [
      '1 .M N... 100644 100644 100644 abc abc a.txt',
      '2 R. N... 100644 100644 100644 abc abc R100 new name.txt', 'old name.txt',
      'u UU N... 100644 100644 100644 100644 a b c both.txt',
      '1 A. N... 000000 100644 100644 000 abc added.txt',
      '1 .D N... 100644 100644 000000 abc abc gone.txt',
      '? 한글 파일.txt',
      '',
    ].join('\0');
    expect(parseChangesZ(z).map((c) => [c.path, c.oldPath, c.status, c.staged, c.unstaged])).toEqual([
      ['a.txt', null, 'modified', false, true],
      ['added.txt', null, 'added', true, false],
      ['both.txt', null, 'conflict', false, true],
      ['gone.txt', null, 'deleted', false, true],
      ['new name.txt', 'old name.txt', 'renamed', true, false],
      ['한글 파일.txt', null, 'untracked', false, true],
    ]);
  });

  it('parses diff-tree --name-status -z', () => {
    expect(parseNameStatusZ(['M', 'a.txt', 'R087', 'old.txt', 'new.txt', 'A', 'b c.txt', 'D', 'x', ''].join('\0'))).toEqual([
      { path: 'a.txt', oldPath: null, status: 'modified' },
      { path: 'new.txt', oldPath: 'old.txt', status: 'renamed' },
      { path: 'b c.txt', oldPath: null, status: 'added' },
      { path: 'x', oldPath: null, status: 'deleted' },
    ]);
  });

  it('rejects paths outside the repo', () => {
    for (const bad of ['../x', '/etc/passwd', 'C:/x', 'a/../../b', 'a//b', '']) expect(() => safeRel(bad)).toThrow();
    expect(safeRel('src\\a.ts')).toBe('src/a.ts');
  });
});

describe('git-ops API', () => {
  let app: FastifyInstance;
  let dataDir: string;
  let root: string;
  let bare: string;
  let other: string;
  const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });
  const get = (url: string) => app.inject({ method: 'GET', url });
  const q = (p: string) => encodeURIComponent(p);

  beforeAll(async () => {
    dataDir = tempDir('gitops');
    root = tempDir('gitops-proj');
    bare = tempDir('gitops-bare');
    other = tempDir('gitops-other');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    resetConfig();
    g(bare, 'init', '-q', '--bare', '-b', 'main');
    g(root, 'init', '-q', '-b', 'main');
    identity(root);
    fs.writeFileSync(path.join(root, 'a.txt'), '1\n2\n3\n');
    fs.writeFileSync(path.join(root, 'old.txt'), 'keep me\n');
    g(root, 'add', '.');
    g(root, 'commit', '-q', '-m', 'first');
    g(root, 'remote', 'add', 'origin', bare);
    g(root, 'push', '-q', '-u', 'origin', 'main');
    const { buildApp } = await import('../../app.js');
    app = await buildApp();
    await post('/api/projects', { rootPath: root, name: 'gitops' });
  });
  afterAll(async () => {
    (await import('./probes.js')).stopProbes();
    (await import('./metrics.js')).opsMetrics.stop();
    await app.close();
    (await import('../../db/index.js')).closeDb();
    rm(dataDir); rm(root); rm(bare); rm(other);
  });

  it('lists changes and shows before/after of working files', async () => {
    fs.writeFileSync(path.join(root, 'a.txt'), '1\nTWO\n3\n');
    g(root, 'mv', 'old.txt', 'renamed.txt');
    fs.writeFileSync(path.join(root, '한글 파일.txt'), '새 파일\n');

    const c = (await get(`/api/ops/git/changes?path=${q(root)}`)).json();
    expect(c.repo.branch).toBe('main');
    expect(c.files.map((f: { path: string; status: string }) => `${f.status}:${f.path}`)).toEqual(['modified:a.txt', 'renamed:renamed.txt', 'untracked:한글 파일.txt']);

    const a = (await get(`/api/ops/git/file?path=${q(root)}&file=a.txt`)).json();
    expect(a).toMatchObject({ before: '1\n2\n3\n', after: '1\nTWO\n3\n', binary: false });
    const r = (await get(`/api/ops/git/file?path=${q(root)}&file=renamed.txt`)).json();
    expect(r).toMatchObject({ oldPath: 'old.txt', before: 'keep me\n', after: 'keep me\n' });
    const u = (await get(`/api/ops/git/file?path=${q(root)}&file=${q('한글 파일.txt')}`)).json();
    expect(u).toMatchObject({ before: null, after: '새 파일\n' });

    expect((await get(`/api/ops/git/file?path=${q(root)}&file=${q('../x')}`)).statusCode).toBe(400);
    expect((await get(`/api/ops/git/file?path=${q(root)}&file=nochange.txt`)).statusCode).toBe(404);
    expect((await get(`/api/ops/git/changes?path=${q(dataDir)}`)).statusCode).toBe(404);
  });

  it('commits only the picked files, then shows the commit in history', async () => {
    expect((await post('/api/ops/git/commit', { path: root, files: ['a.txt'], message: '   ' })).statusCode).toBe(400);
    expect((await post('/api/ops/git/commit', { path: root, files: ['ghost.txt'], message: 'x' })).statusCode).toBe(409);

    const res = await post('/api/ops/git/commit', { path: root, files: ['a.txt', 'renamed.txt'], message: '두 파일 수정\n\n본문 줄' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().repo).toMatchObject({ ahead: 1, untracked: 1, staged: 0, unstaged: 0 });
    const hash = res.json().hash as string;

    const left = (await get(`/api/ops/git/changes?path=${q(root)}`)).json();
    expect(left.files.map((f: { path: string }) => f.path)).toEqual(['한글 파일.txt']);

    const log = (await get(`/api/ops/git/log?path=${q(root)}&limit=1`)).json();
    expect(log.hasMore).toBe(true);
    expect(log.commits[0]).toMatchObject({ subject: '두 파일 수정', author: 'tester' });
    expect(log.commits[0].refs).toContain('HEAD -> main');
    expect(hash.length).toBeGreaterThan(3);
    expect(log.commits[0].hash.startsWith(hash)).toBe(true);

    const d = (await get(`/api/ops/git/commit?path=${q(root)}&hash=${hash}`)).json();
    expect(d.message).toBe('두 파일 수정\n\n본문 줄');
    expect(d.files).toEqual([
      { path: 'a.txt', oldPath: null, status: 'modified' },
      { path: 'renamed.txt', oldPath: 'old.txt', status: 'renamed' },
    ]);
    const fd = (await get(`/api/ops/git/file?path=${q(root)}&file=a.txt&commit=${hash}`)).json();
    expect(fd).toMatchObject({ before: '1\n2\n3\n', after: '1\nTWO\n3\n' });
    // root commit: everything is added
    const first = log.commits.length ? (await get(`/api/ops/git/log?path=${q(root)}&limit=10`)).json().commits.at(-1) : null;
    const fd0 = (await get(`/api/ops/git/file?path=${q(root)}&file=a.txt&commit=${first.hash}`)).json();
    expect(fd0).toMatchObject({ status: 'added', before: null, after: '1\n2\n3\n' });
    expect((await get(`/api/ops/git/commit?path=${q(root)}&hash=not-a-hash`)).statusCode).toBe(400);
  }, 20_000); // slow under full-suite load

  it('pushes, pulls fast-forward, and explains a rejected push and a diverged pull', async () => {
    const p = await post('/api/ops/git/push', { path: root });
    expect(p.statusCode, p.body).toBe(200);
    expect(p.json().repo).toMatchObject({ ahead: 0, behind: 0 });

    // someone else pushes
    g(other, 'clone', '-q', bare, '.');
    identity(other);
    fs.writeFileSync(path.join(other, 'remote.txt'), 'from remote\n');
    g(other, 'add', '.');
    g(other, 'commit', '-q', '-m', 'remote change');
    g(other, 'push', '-q');

    const pl = await post('/api/ops/git/pull', { path: root });
    expect(pl.statusCode, pl.body).toBe(200);
    expect(fs.readFileSync(path.join(root, 'remote.txt'), 'utf-8').replace(/\r\n/g, '\n')).toBe('from remote\n');
    expect(pl.json().repo).toMatchObject({ ahead: 0, behind: 0 });

    // diverge: a local commit and another remote commit
    fs.writeFileSync(path.join(other, 'remote.txt'), 'second\n');
    g(other, 'commit', '-q', '-am', 'remote 2');
    g(other, 'push', '-q');
    const c = await post('/api/ops/git/commit', { path: root, files: ['한글 파일.txt'], message: 'local', push: true });
    expect(c.statusCode).toBe(502);
    expect(c.json().error).toContain('push에 실패');
    expect(c.json().error).toContain('pull로 받은 뒤');
    expect(c.json().result.repo.ahead).toBe(1);
    g(root, 'fetch', '-q');
    const d = await post('/api/ops/git/pull', { path: root });
    expect(d.statusCode).toBe(502);
    expect(d.json().error).toContain('갈라져');
  }, 30_000);

  it('asks before setting an upstream for a new branch', async () => {
    g(root, 'checkout', '-q', '-b', 'feature');
    const p = await post('/api/ops/git/push', { path: root });
    expect(p.statusCode).toBe(428);
    const p2 = await post('/api/ops/git/push', { path: root, setUpstream: true });
    expect(p2.statusCode, p2.body).toBe(200);
    expect(p2.json().repo.upstream).toBe('origin/feature');
  }, 30_000);

  it('makes the first commit of an empty repository', async () => {
    const sub = path.join(root, 'sub');
    fs.mkdirSync(sub);
    g(sub, 'init', '-q', '-b', 'main');
    identity(sub);
    fs.writeFileSync(path.join(sub, 'x.txt'), 'x\n');
    fs.writeFileSync(path.join(sub, 'y.txt'), 'y\n');
    expect((await get(`/api/ops/git/log?path=${q(sub)}`)).json()).toEqual({ commits: [], hasMore: false });
    const r = await post('/api/ops/git/commit', { path: sub, files: ['x.txt'], message: 'init' });
    expect(r.statusCode, r.body).toBe(200);
    expect((await get(`/api/ops/git/changes?path=${q(sub)}`)).json().files.map((f: { path: string }) => f.path)).toEqual(['y.txt']);
  }, 30_000);

  it('finishes a merge even if the picked file left the list (conflict resolved to my side)', async () => {
    const m = path.join(root, 'merging');
    fs.mkdirSync(m);
    g(m, 'init', '-q', '-b', 'main');
    identity(m);
    fs.writeFileSync(path.join(m, 'a.txt'), 'base\n');
    g(m, 'add', '.'); g(m, 'commit', '-q', '-m', 'base');
    g(m, 'checkout', '-q', '-b', 'other');
    fs.writeFileSync(path.join(m, 'a.txt'), 'theirs\n'); g(m, 'commit', '-q', '-am', 'theirs');
    g(m, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(m, 'a.txt'), 'mine\n'); g(m, 'commit', '-q', '-am', 'mine');
    try { g(m, 'merge', 'other'); } catch { /* conflict expected */ }
    expect((await post('/api/ops/git/resolve', { path: m, file: 'a.txt', side: 'ours' })).statusCode).toBe(200);
    expect((await get(`/api/ops/git/changes?path=${q(m)}`)).json().files).toEqual([]);
    // the screen still had a.txt checked from before the resolve
    const r = await post('/api/ops/git/commit', { path: m, files: ['a.txt'], message: 'merge done' });
    expect(r.statusCode, r.body).toBe(200);
    expect(fs.existsSync(path.join(m, '.git', 'MERGE_HEAD'))).toBe(false);
    expect(g(m, 'log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2);
  }, 30_000);
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';
import { classifyKey } from '../core/harness/files.js';

let dataDir = '';
let projDir = '';
let srcCfg = '';
let dstCfg = '';
let app: FastifyInstance;
let projectId = '';

const write = (base: string, rel: string, text: string | Buffer) => {
  const abs = path.join(base, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
};

beforeAll(async () => {
  dataDir = tempDir('t-api');
  projDir = tempDir('t-proj');
  srcCfg = tempDir('t-src');
  dstCfg = tempDir('t-dst');
  process.env['AI_OFFICE_DATA_DIR'] = dataDir;
  process.env['CLAUDE_CONFIG_DIR'] = srcCfg;
  resetConfig();
  write(srcCfg, 'skills/report/SKILL.md', '---\nname: report\ndescription: 주간 보고\n---\n\nreferences/form.md 참고\n');
  write(srcCfg, 'skills/report/references/form.md', '# 양식\n');
  write(srcCfg, 'skills/report/scripts/make.py', 'print("hi")\n');
  write(srcCfg, 'skills/report/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1]));
  write(srcCfg, 'skills/report/node_modules/x/index.js', 'x');
  write(srcCfg, 'skills/other/SKILL.md', '---\nname: other\ndescription: d\n---\nbody\n');
  write(srcCfg, 'commands/git/ship.md', '배포해줘 $ARGUMENTS\n');
  const { buildApp } = await import('../app.js');
  app = await buildApp();
  const r = await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: projDir, name: 't' } });
  projectId = r.json().id;
});

afterAll(async () => {
  await app.close();
  (await import('../db/index.js')).closeDb();
  delete process.env['CLAUDE_CONFIG_DIR'];
  rm(dataDir); rm(projDir); rm(srcCfg); rm(dstCfg);
});

const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });

interface PFile { key: string; path: string; status: string; before: string; after: string; expectedHash: string }
interface PItem { kind: string; name: string; status: string; error: string | null; scope: string; files: PFile[]; extraFiles: string[] }

describe('skill-file keys', () => {
  it('accepts text files inside a skill folder and refuses hidden, deep or escaping paths', () => {
    expect(classifyKey('global:skills/a/references/x.md')).toMatchObject({ kind: 'skill-file', name: 'a' });
    expect(classifyKey('project:.claude/skills/a/scripts/run.py')).toMatchObject({ kind: 'skill-file', name: 'a' });
    expect(classifyKey('global:skills/a/SKILL.md')).toMatchObject({ kind: 'skill' });
    for (const bad of ['global:skills/a/.env', 'global:skills/a/b/c/d/e/f/g.md', 'global:skills/a/../x.md', 'global:skills/.a/x.md', 'global:skills/a/x.']) {
      expect(classifyKey(bad)).toBeNull();
    }
  });
});

describe('skill transfer API', () => {
  let bundle: Record<string, unknown> = {};

  it('exports chosen skills (with sub-files) and commands, skipping binaries and heavy folders', async () => {
    const r = await post('/api/harness/export', { keys: ['global:skills/report/SKILL.md', 'global:commands/git/ship.md'] });
    expect(r.statusCode).toBe(200);
    bundle = r.json();
    expect(bundle).toMatchObject({ format: 'ai-office-skills', version: 1 });
    const items = bundle['items'] as Array<{ kind: string; name: string; files: Array<{ path: string }> }>;
    expect(items.map((i) => `${i.kind}:${i.name}`)).toEqual(['skill:report', 'command:ship']);
    expect(items[0]!.files.map((f) => f.path)).toEqual(['SKILL.md', 'references/form.md', 'scripts/make.py']);
    expect(items[1]!.files.map((f) => f.path)).toEqual(['git/ship.md']);
    const skipped = bundle['skipped'] as Array<{ path: string; reason: string }>;
    expect(skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'logo.png', reason: '텍스트가 아님' }),
      expect.objectContaining({ path: 'node_modules/', reason: '제외 폴더' }),
    ]));
    // No machine paths travel in the file
    expect(JSON.stringify(bundle)).not.toContain(path.basename(srcCfg));
  });

  it('refuses non-skill keys and an empty choice', async () => {
    expect((await post('/api/harness/export', { keys: ['global:settings.json'] })).statusCode).toBe(400);
    expect((await post('/api/harness/export', { keys: [] })).statusCode).toBe(400);
    expect((await post('/api/harness/export', { keys: ['global:skills/missing/SKILL.md'] })).statusCode).toBe(404);
  });

  it('previews into another PC as new, writes through the normal path, then shows same', async () => {
    process.env['CLAUDE_CONFIG_DIR'] = dstCfg;
    const p = await post('/api/harness/import-preview', { layer: 'global', bundle });
    expect(p.statusCode).toBe(200);
    const items = p.json().items as PItem[];
    expect(items.map((i) => [i.name, i.status, i.scope])).toEqual([['report', 'new', 'global'], ['ship', 'new', 'global']]);
    expect(items[0]!.files.map((f) => f.key)).toEqual(['global:skills/report/SKILL.md', 'global:skills/report/references/form.md', 'global:skills/report/scripts/make.py']);

    for (const f of items.flatMap((i) => i.files)) {
      const w = await post('/api/harness/write', { key: f.key, text: f.after, expectedHash: f.expectedHash, reason: '스킬 가져오기', source: 'import' });
      expect(w.statusCode).toBe(201);
      expect(w.json().source).toBe('import');
    }
    expect(fs.readFileSync(path.join(dstCfg, 'skills', 'report', 'references', 'form.md'), 'utf-8')).toBe('# 양식\n');
    expect(fs.readFileSync(path.join(dstCfg, 'commands', 'git', 'ship.md'), 'utf-8')).toBe('배포해줘 $ARGUMENTS\n');

    const again = (await post('/api/harness/import-preview', { layer: 'global', bundle })).json().items as PItem[];
    expect(again.map((i) => i.status)).toEqual(['same', 'same']);
  });

  it('marks a locally edited skill as changed, with the diff and the files only this PC has', async () => {
    write(dstCfg, 'skills/report/SKILL.md', '---\nname: report\ndescription: 내가 고침\n---\n');
    write(dstCfg, 'skills/report/notes.md', '내 메모\n');
    const items = (await post('/api/harness/import-preview', { layer: 'global', bundle })).json().items as PItem[];
    const report = items.find((i) => i.name === 'report')!;
    expect(report.status).toBe('changed');
    expect(report.files.find((f) => f.path === 'SKILL.md')).toMatchObject({ status: 'changed', before: expect.stringContaining('내가 고침') });
    expect(report.files.find((f) => f.path === 'references/form.md')!.status).toBe('same');
    expect(report.extraFiles).toEqual(['notes.md']);
  });

  it('imports into a project with the project scope', async () => {
    const items = (await post('/api/harness/import-preview', { projectId, layer: 'project', bundle })).json().items as PItem[];
    expect(items[0]).toMatchObject({ status: 'new', scope: 'personal' });
    expect(items[0]!.files[0]!.key).toBe('project:.claude/skills/report/SKILL.md');
    expect(items[1]!.files[0]!.key).toBe('project:.claude/commands/git/ship.md');
    expect((await post('/api/harness/import-preview', { layer: 'project', bundle })).statusCode).toBe(400);
  });

  it('rejects files that are not bundles and marks bad items invalid without failing the rest', async () => {
    const bad = await post('/api/harness/import-preview', { layer: 'global', bundle: { hello: 1 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain('AI Office 스킬 파일이 아닙니다');

    const evil = {
      ...bundle,
      items: [
        { kind: 'skill', name: 'esc', files: [{ path: 'SKILL.md', text: 'x' }, { path: '../../settings.json', text: '{}' }] },
        { kind: 'skill', name: 'nomain', files: [{ path: 'a.md', text: 'x' }] },
        { kind: 'skill', name: 'bad name', files: [{ path: 'SKILL.md', text: 'x' }] },
        { kind: 'command', name: 'ship', files: [{ path: 'git/other.md', text: 'x' }] },
        { kind: 'skill', name: 'ok', files: [{ path: 'SKILL.md', text: 'x' }] },
      ],
    };
    const items = (await post('/api/harness/import-preview', { layer: 'global', bundle: evil })).json().items as PItem[];
    expect(items.map((i) => i.status)).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'new']);
    expect(items[0]!.error).toContain('잘못된 파일 경로');
    expect(items[1]!.error).toBe('SKILL.md가 없습니다');
  });
});

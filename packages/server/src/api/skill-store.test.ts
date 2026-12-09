import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../config.js';
import { tempDir, rm } from '../test-utils.js';

let dataDir = '';
let srcCfg = '';
let dstCfg = '';
let store = '';
let app: FastifyInstance;

const write = (base: string, rel: string, text: string) => {
  const abs = path.join(base, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
};

beforeAll(async () => {
  dataDir = tempDir('ss-api');
  srcCfg = tempDir('ss-src');
  dstCfg = tempDir('ss-dst');
  store = path.join(tempDir('ss-store'), 'skill-store'); // does not exist yet, like a fresh clone
  process.env['AI_OFFICE_DATA_DIR'] = dataDir;
  process.env['CLAUDE_CONFIG_DIR'] = srcCfg;
  process.env['AI_OFFICE_SKILL_STORE'] = store;
  resetConfig();
  write(srcCfg, 'skills/report/SKILL.md', '---\nname: report\ndescription: 주간 보고\n---\n\nreferences/form.md 참고\n');
  write(srcCfg, 'skills/report/references/form.md', '# 양식\n');
  write(srcCfg, 'skills/other/SKILL.md', '---\nname: other\ndescription: d\n---\nbody\n');
  write(srcCfg, 'commands/git/ship.md', '배포해줘 $ARGUMENTS\n');
  const { buildApp } = await import('../app.js');
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  (await import('../db/index.js')).closeDb();
  delete process.env['CLAUDE_CONFIG_DIR'];
  delete process.env['AI_OFFICE_SKILL_STORE'];
  rm(dataDir); rm(srcCfg); rm(dstCfg); rm(path.dirname(store));
});

const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });
const get = (url: string) => app.inject({ method: 'GET', url });

interface PFile { key: string; path: string; status: string; before: string; after: string; expectedHash: string }
interface PItem { kind: string; name: string; status: string; files: PFile[]; extraFiles: string[] }
interface SItem { id: string; kind: string; name: string; key: string; files: Array<{ key: string; path: string; hash: string; bytes: number }>; bytes: number }

async function upload(keys: string[]): Promise<PItem[]> {
  const p = await post('/api/skill-store/upload-preview', { keys });
  expect(p.statusCode, p.body).toBe(200);
  const items = p.json().items as PItem[];
  for (const f of items.flatMap((i) => i.files).filter((x) => x.status !== 'same')) {
    const w = await post('/api/skill-store/write', { key: f.key, text: f.after, expectedHash: f.expectedHash, reason: '보관함에 올리기' });
    expect(w.statusCode, w.body).toBe(201);
    expect(w.json().source).toBe('store');
  }
  return items;
}

describe('skill store', () => {
  it('is empty (and not created) before anything is uploaded', async () => {
    const r = await get('/api/skill-store');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ items: [] });
    expect(path.resolve(r.json().dir)).toBe(path.resolve(store));
    expect(fs.existsSync(store)).toBe(false);
    const b = await post('/api/skill-store/bundle', {});
    expect(b.json()).toMatchObject({ format: 'ai-office-skills', items: [] });
  });

  it('uploads chosen skills as plain files in the store layout, then reports them as same', async () => {
    const first = await upload(['global:skills/report/SKILL.md', 'global:commands/git/ship.md']);
    expect(first.map((i) => [i.name, i.status])).toEqual([['report', 'new'], ['ship', 'new']]);
    expect(fs.readFileSync(path.join(store, 'skills', 'report', 'references', 'form.md'), 'utf-8')).toBe('# 양식\n');
    expect(fs.readFileSync(path.join(store, 'commands', 'git', 'ship.md'), 'utf-8')).toBe('배포해줘 $ARGUMENTS\n');
    expect(fs.existsSync(path.join(store, 'skills', 'other'))).toBe(false);

    const again = (await post('/api/skill-store/upload-preview', { keys: ['global:skills/report/SKILL.md'] })).json().items as PItem[];
    expect(again[0]!.status).toBe('same');
  });

  it('lists store items with files, sizes and hashes', async () => {
    const { items } = (await get('/api/skill-store')).json() as { items: SItem[] };
    expect(items.map((i) => i.id)).toEqual(['command:git/ship.md', 'skill:report']);
    const report = items.find((i) => i.name === 'report')!;
    expect(report.files.map((f) => f.path)).toEqual(['SKILL.md', 'references/form.md']);
    expect(report.files.every((f) => f.hash.length === 32 && f.bytes > 0)).toBe(true);
    expect(report.key).toBe('global:skills/report/SKILL.md');
  });

  it('shows an edited source as changed, with the store content as "before"', async () => {
    write(srcCfg, 'skills/report/SKILL.md', '---\nname: report\ndescription: 고침\n---\n');
    const items = (await post('/api/skill-store/upload-preview', { keys: ['global:skills/report/SKILL.md'] })).json().items as PItem[];
    expect(items[0]!.status).toBe('changed');
    const main = items[0]!.files.find((f) => f.path === 'SKILL.md')!;
    expect(main.before).toContain('주간 보고');
    expect(main.after).toContain('고침');
    await upload(['global:skills/report/SKILL.md']);
    expect(fs.readFileSync(path.join(store, 'skills', 'report', 'SKILL.md'), 'utf-8')).toContain('고침');
  });

  it('refuses a stale write and keys outside skills/commands', async () => {
    const stale = await post('/api/skill-store/write', { key: 'global:skills/report/SKILL.md', text: 'x', expectedHash: 'nope', reason: 't' });
    expect(stale.statusCode).toBe(409);
    for (const key of ['global:settings.json', 'global:CLAUDE.md', 'project:CLAUDE.md', 'global:skills/../x.md']) {
      const r = await post('/api/skill-store/write', { key, text: 'x', expectedHash: 'e3b0c44298fc1c149afbf4c8996fb924', reason: 't' });
      expect(r.statusCode, key).toBeGreaterThanOrEqual(400);
    }
  });

  it('receives from the store into another PC through the normal import preview and harness write', async () => {
    const bundle = (await post('/api/skill-store/bundle', {})).json();
    expect(bundle.items.map((i: { name: string }) => i.name)).toEqual(['ship', 'report']);
    process.env['CLAUDE_CONFIG_DIR'] = dstCfg;
    const p = (await post('/api/harness/import-preview', { layer: 'global', bundle })).json().items as PItem[];
    expect(p.map((i) => i.status)).toEqual(['new', 'new']);
    expect(fs.existsSync(path.join(store, 'CLAUDE.md'))).toBe(false);
    for (const f of p.flatMap((i) => i.files)) {
      expect((await post('/api/harness/write', { key: f.key, text: f.after, expectedHash: f.expectedHash, reason: '스킬 가져오기', source: 'import' })).statusCode).toBe(201);
    }
    expect(fs.readFileSync(path.join(dstCfg, 'skills', 'report', 'references', 'form.md'), 'utf-8')).toBe('# 양식\n');
    process.env['CLAUDE_CONFIG_DIR'] = srcCfg;
  });

  it('bundles only the asked ids', async () => {
    const b = (await post('/api/skill-store/bundle', { ids: ['command:git/ship.md'] })).json();
    expect(b.items.map((i: { name: string }) => i.name)).toEqual(['ship']);
  });

  it('deletes an item file by file, backs the files up, and leaves no empty folders behind', async () => {
    const { items } = (await get('/api/skill-store')).json() as { items: SItem[] };
    const report = items.find((i) => i.name === 'report')!;
    // sub-files first, SKILL.md last (the UI does the same)
    const ordered = [...report.files].sort((a, b) => Number(a.path === 'SKILL.md') - Number(b.path === 'SKILL.md'));
    const ids: number[] = [];
    for (const f of ordered) {
      const w = await post('/api/skill-store/write', { key: f.key, text: null, expectedHash: f.hash, reason: '보관함에서 삭제' });
      expect(w.statusCode, w.body).toBe(201);
      ids.push(w.json().id);
    }
    expect(fs.existsSync(path.join(store, 'skills', 'report'))).toBe(false);
    expect(fs.existsSync(path.join(store, 'skills'))).toBe(true); // the root stays
    // the deleted content is still on disk as a backup
    const back = fs.readFileSync(path.join(dataDir, 'backups', String(ids[0]), 'before'), 'utf-8');
    expect(back).toBe('# 양식\n');

    const ship = items.find((i) => i.name === 'ship')!;
    expect((await post('/api/skill-store/write', { key: ship.files[0]!.key, text: null, expectedHash: ship.files[0]!.hash, reason: '보관함에서 삭제' })).statusCode).toBe(201);
    expect(fs.existsSync(path.join(store, 'commands', 'git'))).toBe(false);
    expect(((await get('/api/skill-store')).json() as { items: SItem[] }).items).toEqual([]);
  });
});

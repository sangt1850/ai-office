import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resetConfig } from '../config.js';

const testDataDir = path.resolve('./test-data');

beforeAll(() => {
  fs.mkdirSync(testDataDir, { recursive: true });
  process.env['AI_OFFICE_DATA_DIR'] = testDataDir;
  resetConfig();
});

afterAll(async () => {
  const { closeDb } = await import('./index.js');
  closeDb();
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

describe('database', () => {
  it('should initialize and create tables', async () => {
    const { getDb } = await import('./index.js');
    const db = getDb();
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    ).all();
    const names = tables.map(t => t['name'] as string);

    expect(names).toContain('project');
    expect(names).toContain('unit');
    expect(names).toContain('thread');
    expect(names).toContain('task');
    expect(names).toContain('message');
    expect(names).toContain('session');
    expect(names).toContain('usage');
  });

  it('should track migrations', async () => {
    const { getDb } = await import('./index.js');
    const db = getDb();
    const migrations = db.prepare('SELECT name FROM _migrations').all();
    expect(migrations.length).toBeGreaterThan(0);
    expect(migrations[0]!['name']).toBe('001_init.sql');
  });
});

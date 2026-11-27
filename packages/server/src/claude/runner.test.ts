import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resetConfig } from '../config.js';
import { runOneshot, readRulesFor } from './runner.js';

const testDataDir = path.resolve('./test-data-runner');
const fakeClaude = path.resolve(import.meta.dirname, '../../../../tools/fake-claude/src/index.ts');

beforeAll(() => {
  fs.mkdirSync(testDataDir, { recursive: true });
  process.env['AI_OFFICE_DATA_DIR'] = testDataDir;
  process.env['CLAUDE_BIN'] = `node --import tsx/esm ${fakeClaude}`;
  resetConfig();
});

afterAll(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
  delete process.env['CLAUDE_BIN'];
});

describe('runOneshot', () => {
  it('should return text from oneshot', async () => {
    const result = await runOneshot({
      prompt: 'test',
      cwd: process.cwd(),
    });

    expect(result.text).toBeTruthy();
  }, 15000);
});

describe('readRulesFor', () => {
  it('builds absolute-path read rules for Windows and POSIX folders', () => {
    expect(readRulesFor('C:\\work\\crm\\')).toEqual(['Read(//C:/work/crm/**)', 'Glob(//C:/work/crm/**)', 'Grep(//C:/work/crm/**)']);
    expect(readRulesFor('/home/me/app')).toEqual(['Read(//home/me/app/**)', 'Glob(//home/me/app/**)', 'Grep(//home/me/app/**)']);
  });
});

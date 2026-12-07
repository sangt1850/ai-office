import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ensureTranscriptAvailable } from './session-service.js';
import { transcriptDir } from '../claude/transcript.js';
import { tempDir, rm } from '../test-utils.js';

const root = tempDir('session-svc');
afterAll(() => rm(root));
const SID = '9349763c-b1db-4522-bb5f-f5d8099a69ef';
const cwd = process.platform === 'win32' ? 'C:\proj\app' : '/proj/app';

describe('ensureTranscriptAvailable', () => {
  it('copies the transcript to the target config dir without overwriting', () => {
    const from = path.join(root, 'a');
    const to = path.join(root, 'b');
    fs.mkdirSync(transcriptDir(from, cwd), { recursive: true });
    fs.writeFileSync(path.join(transcriptDir(from, cwd), `${SID}.jsonl`), 'original');
    ensureTranscriptAvailable(SID, cwd, from, to);
    const dst = path.join(transcriptDir(to, cwd), `${SID}.jsonl`);
    expect(fs.readFileSync(dst, 'utf-8')).toBe('original');
    fs.writeFileSync(dst, 'newer');
    ensureTranscriptAvailable(SID, cwd, from, to);
    expect(fs.readFileSync(dst, 'utf-8')).toBe('newer');
  });

  it('throws when the source transcript is missing', () => {
    expect(() => ensureTranscriptAvailable(SID, cwd, path.join(root, 'x'), path.join(root, 'y'))).toThrow();
  });
});

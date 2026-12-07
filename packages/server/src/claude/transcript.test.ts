import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { encodeProjectDir, transcriptDir, readTranscriptHead, readTranscriptTitle, deriveTitle, listTranscripts, isSessionId } from './transcript.js';
import { tempDir, rm } from '../test-utils.js';

const dir = tempDir('transcripts');
afterAll(() => rm(dir));

const S1 = '9349763c-b1db-4522-bb5f-f5d8099a69ef';
const S2 = '39755814-c4de-489f-9131-f5d12041eadc';

function line(o: unknown): string { return JSON.stringify(o) + '\n'; }

describe('encodeProjectDir', () => {
  it('matches the folder name Claude Code uses (verified)', () => {
    expect(encodeProjectDir('C:\\bizbee\\ai-office')).toBe('C--bizbee-ai-office');
    expect(encodeProjectDir('C:\\Users\\x\\scratchpad\\hookprobe\\proj 한글')).toBe('C--Users-x-scratchpad-hookprobe-proj---');
    expect(encodeProjectDir('/home/u/my_app')).toBe('-home-u-my-app');
  });

  it('transcriptDir accepts forward-slash project paths', () => {
    const d = transcriptDir('/cfg', 'C:/bizbee/ai-office');
    expect(path.basename(d)).toBe('C--bizbee-ai-office');
  });
});

describe('readTranscriptHead', () => {
  it('finds the first real user prompt, skipping meta and command wrappers', () => {
    const f = path.join(dir, `${S1}.jsonl`);
    fs.writeFileSync(f,
      line({ type: 'last-prompt', sessionId: S1 }) +
      line({ type: 'user', isMeta: true, timestamp: '2026-11-26T01:00:00.000Z', message: { role: 'user', content: 'meta stuff' } }) +
      line({ type: 'user', timestamp: '2026-11-26T01:00:01.000Z', message: { role: 'user', content: '<command-name>/clear</command-name>' } }) +
      'not json\n' +
      line({ type: 'user', timestamp: '2026-11-26T01:00:02.000Z', message: { role: 'user', content: [{ type: 'text', text: '회원 탈퇴 기능 추가해줘' }] } }) +
      line({ type: 'user', message: { role: 'user', content: 'second' } }),
    );
    const h = readTranscriptHead(f);
    expect(h.firstPrompt).toBe('회원 탈퇴 기능 추가해줘');
    expect(h.startedAt).toBe('2026-11-26T01:00:02.000Z');
  });

  it('returns nulls for a missing file or no prompt', () => {
    expect(readTranscriptHead(path.join(dir, 'nope.jsonl'))).toEqual({ firstPrompt: null, startedAt: null });
    const f = path.join(dir, `${S2}.jsonl`);
    fs.writeFileSync(f, line({ type: 'mode', timestamp: '2026-11-26T00:00:00.000Z' }));
    expect(readTranscriptHead(f)).toEqual({ firstPrompt: null, startedAt: '2026-11-26T00:00:00.000Z' });
  });

  it('truncates long prompts to 200 chars', () => {
    const f = path.join(dir, 'long.jsonl');
    fs.writeFileSync(f, line({ type: 'user', message: { content: 'x'.repeat(500) } }));
    expect(readTranscriptHead(f).firstPrompt).toHaveLength(200);
  });
});

describe('listTranscripts', () => {
  it('lists only <uuid>.jsonl files, newest first', () => {
    fs.writeFileSync(path.join(dir, 'notes.jsonl'), '');
    fs.mkdirSync(path.join(dir, S1), { recursive: true });
    const older = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(dir, `${S2}.jsonl`), older, older);
    const list = listTranscripts(dir);
    expect(list.map((t) => t.sessionId)).toEqual([S1, S2]);
    expect(list[0]!.sizeBytes).toBeGreaterThan(0);
  });

  it('returns [] for a missing folder', () => {
    expect(listTranscripts(path.join(dir, 'missing'))).toEqual([]);
  });

  it('isSessionId', () => {
    expect(isSessionId(S1)).toBe(true);
    expect(isSessionId('../etc/passwd')).toBe(false);
    expect(isSessionId('latest')).toBe(false);
  });
});

describe('readTranscriptTitle / deriveTitle', () => {
  it('prefers custom-title over ai-title and reads entries from the tail of a big file', () => {
    const f = path.join(dir, 'title-a.jsonl');
    const filler = line({ type: 'assistant', message: { content: 'x'.repeat(1000) } }).repeat(400);
    fs.writeFileSync(f, line({ type: 'ai-title', aiTitle: '첫 제목' }) + filler + line({ type: 'ai-title', aiTitle: '나중 제목' }));
    expect(readTranscriptTitle(f)).toBe('나중 제목');
    fs.appendFileSync(f, line({ type: 'custom-title', customTitle: '내가 정한 제목' }));
    expect(readTranscriptTitle(f)).toBe('내가 정한 제목');
  });

  it('returns null when there is no title entry or file', () => {
    const f = path.join(dir, 'title-b.jsonl');
    fs.writeFileSync(f, line({ type: 'user', message: { content: 'hi' } }));
    expect(readTranscriptTitle(f)).toBeNull();
    expect(readTranscriptTitle(path.join(dir, 'missing.jsonl'))).toBeNull();
  });

  it('derives a short title from the first meaningful line', () => {
    expect(deriveTitle('## 로그인 버그 고쳐줘\n상세 내용')).toBe('로그인 버그 고쳐줘');
    expect(deriveTitle('`a.ts` 정리')).toBe('a.ts 정리');
    expect(deriveTitle('가'.repeat(80))).toHaveLength(50);
    expect(deriveTitle(null)).toBeNull();
    expect(deriveTitle('   \n  ')).toBeNull();
  });
});

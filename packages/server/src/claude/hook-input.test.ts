import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseHookInput, compactPayload } from './hook-input.js';
import { FIXTURES, readFixture } from '../test-utils.js';

describe('parseHookInput (real Claude Code 2.1.332 samples)', () => {
  const files = fs.readdirSync(path.join(FIXTURES, 'hooks')).filter((f) => f.endsWith('.json'));

  it('has samples for every event the status reporter uses', () => {
    const names = files.map((f) => f.replace(/(-\d)?\.json$/, ''));
    for (const e of ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification-permission_prompt', 'Notification-idle_prompt', 'Stop', 'SessionEnd']) {
      expect(names).toContain(e);
    }
  });

  it.each(files)('parses %s', (f) => {
    const raw = readFixture(`hooks/${f}`);
    const ev = parseHookInput(raw);
    expect(ev).not.toBeNull();
    expect(ev!.event).toBe((raw as Record<string, unknown>)['hook_event_name']);
    expect(ev!.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(ev!.transcriptPath).toMatch(/\.jsonl$/);
    expect(ev!.cwd).toContain('proj 한글');
  });

  it('extracts notification type and message', () => {
    const p = parseHookInput(readFixture('hooks/Notification-permission_prompt.json'))!;
    expect(p.notificationType).toBe('permission_prompt');
    expect(p.message).toBe('Claude needs your permission');
    const i = parseHookInput(readFixture('hooks/Notification-idle_prompt.json'))!;
    expect(i.notificationType).toBe('idle_prompt');
  });

  it('extracts tool name, source and reason', () => {
    expect(parseHookInput(readFixture('hooks/PostToolUse.json'))!.toolName).toBe('Bash');
    expect(parseHookInput(readFixture('hooks/SessionStart.json'))!.source).toBe('startup');
    expect(parseHookInput(readFixture('hooks/SessionEnd.json'))!.reason).toBeTruthy();
  });

  it('rejects payloads without hook_event_name', () => {
    expect(parseHookInput({ session_id: 'x' })).toBeNull();
    expect(parseHookInput(null)).toBeNull();
    expect(parseHookInput('Stop')).toBeNull();
  });

  it('keeps unknown fields in raw', () => {
    const ev = parseHookInput({ hook_event_name: 'FutureEvent', brand_new: 1 })!;
    expect(ev.event).toBe('FutureEvent');
    expect(ev.raw['brand_new']).toBe(1);
  });
});

describe('compactPayload', () => {
  it('drops tool_response and truncates long text', () => {
    const raw = readFixture('hooks/PostToolUse.json') as Record<string, unknown>;
    const c = compactPayload({ ...raw, prompt: 'x'.repeat(1000), big: 'y'.repeat(5000) });
    expect(c['tool_response']).toBeUndefined();
    expect((c['prompt'] as string).length).toBe(500);
    expect((c['big'] as string).length).toBeLessThan(2100);
    expect(c['tool_name']).toBe('Bash');
  });
});

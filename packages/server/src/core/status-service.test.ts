import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resetConfig } from '../config.js';
import { tempDir, rm, readFixture } from '../test-utils.js';
import { parseHookInput, type ParsedHookInput } from '../claude/hook-input.js';
import type { TerminalState, WaitReason } from '@ai-office/shared';

let dir = '';
let mod: typeof import('./status-service.js');
let bus: typeof import('../event-bus.js');
let db: typeof import('../db/index.js');

beforeAll(async () => {
  dir = tempDir('status');
  process.env['AI_OFFICE_DATA_DIR'] = dir;
  resetConfig();
  mod = await import('./status-service.js');
  bus = await import('../event-bus.js');
  db = await import('../db/index.js');
});

afterAll(() => {
  db.closeDb();
  rm(dir);
});

const ev = (name: string): ParsedHookInput => parseHookInput(readFixture(`hooks/${name}.json`))!;
const st = (state: TerminalState, waitReason: WaitReason | null = null) => ({ state, waitReason });

describe('nextState', () => {
  it.each([
    ['SessionStart', st('starting'), 'idle', null],
    ['UserPromptSubmit', st('idle'), 'working', null],
    ['Notification-permission_prompt', st('working'), 'waiting', 'permission'],
    ['PostToolUse', st('waiting', 'permission'), 'working', null],
    ['Stop', st('working'), 'done', null],
    ['SessionEnd', st('idle'), 'ended', null],
  ] as const)('%s: %o → %s', (name, cur, state, reason) => {
    expect(mod.nextState(cur, ev(name))).toEqual({ state, waitReason: reason });
  });

  it('idle_prompt does not override done/idle', () => {
    expect(mod.nextState(st('done'), ev('Notification-idle_prompt'))).toBeNull();
    expect(mod.nextState(st('idle'), ev('Notification-idle_prompt'))).toBeNull();
  });

  it('idle_prompt while working means Claude asked for input', () => {
    expect(mod.nextState(st('working'), ev('Notification-idle_prompt'))).toEqual({ state: 'waiting', waitReason: 'input' });
  });

  it('PostToolUse while already working is a no-op', () => {
    expect(mod.nextState(st('working'), ev('PostToolUse'))).toBeNull();
  });

  it('unknown events are ignored', () => {
    expect(mod.nextState(st('idle'), parseHookInput({ hook_event_name: 'Mystery' })!)).toBeNull();
  });
});

describe('statusService flow', () => {
  const events: Array<Record<string, unknown>> = [];
  let off: () => void;
  beforeEach(() => {
    mod.statusService.clearAll();
    events.length = 0;
    off?.();
    off = bus.eventBus.on('ws:broadcast', (p) => events.push(p as Record<string, unknown>));
  });

  it('runs a full turn with a permission prompt and records events', () => {
    const s = mod.statusService;
    s.register({ ptyId: 't1', projectId: 'p1', label: 'Terminal 1', index: 1 });
    expect(s.get('t1')!.state).toBe('starting');

    s.handleHook('t1', 'p1', ev('SessionStart'));
    expect(s.get('t1')!.state).toBe('idle');
    expect(s.get('t1')!.sessionId).toBeTruthy();

    s.handleHook('t1', 'p1', ev('UserPromptSubmit'));
    expect(s.get('t1')!.state).toBe('working');

    s.handleHook('t1', 'p1', ev('Notification-permission_prompt'));
    expect(s.get('t1')).toMatchObject({ state: 'waiting', waitReason: 'permission', seen: false, message: 'Claude needs your permission' });

    s.handleHook('t1', 'p1', ev('PostToolUse'));
    expect(s.get('t1')).toMatchObject({ state: 'working', waitReason: null, lastTool: 'Bash' });

    s.handleHook('t1', 'p1', ev('Stop'));
    expect(s.get('t1')).toMatchObject({ state: 'done', seen: false });

    s.markSeen('t1');
    expect(s.get('t1')).toMatchObject({ state: 'idle', seen: true });

    const statusMsgs = events.filter((e) => e['type'] === 'terminal.status');
    expect(statusMsgs.length).toBeGreaterThanOrEqual(7);

    const rows = db.getDb().prepare(`SELECT event, detail FROM hook_event WHERE terminal_id = 't1' ORDER BY id`).all();
    expect(rows.map((r) => r['event'])).toEqual(['SessionStart', 'UserPromptSubmit', 'Notification', 'PostToolUse', 'Stop']);
    expect(rows[2]!['detail']).toBe('permission_prompt');
  });

  it('does not broadcast when the state does not change', () => {
    const s = mod.statusService;
    s.register({ ptyId: 't2', projectId: 'p1', label: 'T', index: 2 });
    s.handleHook('t2', 'p1', ev('UserPromptSubmit'));
    const n = events.length;
    s.handleHook('t2', 'p1', ev('PostToolUse'));
    s.handleHook('t2', 'p1', ev('PostToolUse'));
    expect(events.length).toBe(n);
  });

  it('records events for unknown terminals but returns undefined', () => {
    expect(mod.statusService.handleHook('nope', 'p1', ev('Stop'))).toBeUndefined();
    const row = db.getDb().prepare(`SELECT COUNT(*) AS n FROM hook_event WHERE terminal_id = 'nope'`).get();
    expect(Number(row!['n'])).toBe(1);
  });

  it('rename, list and remove', () => {
    const s = mod.statusService;
    s.register({ ptyId: 'a', projectId: 'p1', label: 'A', index: 1 });
    s.register({ ptyId: 'b', projectId: 'p2', label: 'B', index: 1 });
    s.rename('a', 'Renamed');
    expect(s.get('a')!.label).toBe('Renamed');
    expect(s.list('p1').map((x) => x.ptyId)).toEqual(['a']);
    expect(s.list()).toHaveLength(2);
    s.remove('a');
    expect(s.get('a')).toBeUndefined();
    expect(events.some((e) => e['type'] === 'terminal.removed' && e['ptyId'] === 'a')).toBe(true);
  });

  it('markSeen on unknown terminal returns undefined', () => {
    expect(mod.statusService.markSeen('missing')).toBeUndefined();
  });

  it('prune keeps recent events', () => {
    expect(mod.statusService.prune(30)).toBe(0);
  });
});

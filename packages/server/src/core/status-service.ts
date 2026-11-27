import type { TerminalStatus, TerminalState, WaitReason } from '@ai-office/shared';
import { eventBus } from '../event-bus.js';
import { getDb } from '../db/index.js';
import { compactPayload, type ParsedHookInput } from '../claude/hook-input.js';

export interface TerminalInfo {
  ptyId: string;
  projectId: string;
  label: string;
  index: number;
}

/** Pure transition function. Returns null when the event does not change state. */
export function nextState(
  cur: { state: TerminalState; waitReason: WaitReason | null },
  ev: ParsedHookInput,
): { state: TerminalState; waitReason: WaitReason | null } | null {
  switch (ev.event) {
    case 'SessionStart':
      // resume/clear/compact keep the current activity; startup means ready for input
      return ev.source === 'compact' ? null : { state: 'idle', waitReason: null };
    case 'UserPromptSubmit':
      return { state: 'working', waitReason: null };
    case 'PostToolUse':
    case 'PreToolUse':
      // A tool ran: if we were waiting for permission, the user answered.
      return cur.state === 'working' ? null : { state: 'working', waitReason: null };
    case 'Notification':
      if (ev.notificationType === 'permission_prompt') return { state: 'waiting', waitReason: 'permission' };
      // idle_prompt and others: Claude waits for the user. After Stop we already show done.
      if (cur.state === 'done' || cur.state === 'idle') return null;
      return { state: 'waiting', waitReason: 'input' };
    case 'Stop':
      return { state: 'done', waitReason: null };
    case 'SessionEnd':
      return { state: 'ended', waitReason: null };
    default:
      return null;
  }
}

class StatusService {
  private statuses = new Map<string, TerminalStatus>();

  register(info: TerminalInfo): TerminalStatus {
    const s: TerminalStatus = {
      ...info,
      state: 'starting',
      waitReason: null,
      sessionId: null,
      lastTool: null,
      message: null,
      changedAt: new Date().toISOString(),
      seen: true,
    };
    this.statuses.set(info.ptyId, s);
    this.broadcast(s);
    return s;
  }

  rename(ptyId: string, label: string): void {
    const s = this.statuses.get(ptyId);
    if (!s) return;
    s.label = label;
    this.broadcast(s);
  }

  remove(ptyId: string): void {
    const s = this.statuses.get(ptyId);
    if (!s) return;
    this.statuses.delete(ptyId);
    eventBus.emit('ws:broadcast', { type: 'terminal.removed', ptyId, projectId: s.projectId });
  }

  get(ptyId: string): TerminalStatus | undefined {
    return this.statuses.get(ptyId);
  }

  list(projectId?: string): TerminalStatus[] {
    const all = [...this.statuses.values()];
    return projectId ? all.filter((s) => s.projectId === projectId) : all;
  }

  /** User looked at the terminal: done → idle, and clear the unseen flag. */
  markSeen(ptyId: string): TerminalStatus | undefined {
    const s = this.statuses.get(ptyId);
    if (!s) return undefined;
    let changed = !s.seen;
    s.seen = true;
    if (s.state === 'done') {
      s.state = 'idle';
      s.changedAt = new Date().toISOString();
      changed = true;
    }
    if (changed) this.broadcast(s);
    return s;
  }

  handleHook(terminalId: string, projectId: string | undefined, ev: ParsedHookInput): TerminalStatus | undefined {
    this.record(terminalId, projectId, ev);
    const s = this.statuses.get(terminalId);
    if (!s) return undefined;

    if (ev.sessionId) s.sessionId = ev.sessionId;
    if (ev.toolName && (ev.event === 'PostToolUse' || ev.event === 'PreToolUse')) s.lastTool = ev.toolName;

    const n = nextState(s, ev);
    if (!n) return s;
    if (n.state === s.state && n.waitReason === s.waitReason) return s;

    s.state = n.state;
    s.waitReason = n.waitReason;
    s.message = ev.event === 'Notification' ? ev.message : null;
    s.changedAt = new Date().toISOString();
    s.seen = !(n.state === 'done' || n.state === 'waiting');
    this.broadcast(s);
    return s;
  }

  private record(terminalId: string, projectId: string | undefined, ev: ParsedHookInput): void {
    try {
      const detail = ev.notificationType ?? ev.toolName ?? ev.source ?? ev.reason ?? null;
      getDb().prepare(
        `INSERT INTO hook_event (project_id, terminal_id, session_id, event, detail, payload_json) VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(projectId ?? null, terminalId, ev.sessionId, ev.event, detail, JSON.stringify(compactPayload(ev.raw)));
    } catch (err) {
      console.error('[status] failed to record hook event:', err);
    }
  }

  private broadcast(s: TerminalStatus): void {
    eventBus.emit('ws:broadcast', { type: 'terminal.status', status: { ...s } });
  }

  /** Delete stored hook events older than `days`. */
  prune(days = 30): number {
    const r = getDb().prepare(`DELETE FROM hook_event WHERE at < datetime('now', ?)`).run(`-${days} days`);
    return r.changes;
  }

  clearAll(): void {
    this.statuses.clear();
  }
}

export const statusService = new StatusService();

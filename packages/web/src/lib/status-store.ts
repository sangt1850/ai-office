/**
 * Live terminal status (server data pushed over WS). Kept in a tiny external
 * store instead of Zustand, which is reserved for UI state.
 */
import { useSyncExternalStore } from 'react';
import type { TerminalStatus, TerminalState } from '@ai-office/shared';
import { api } from '../api/client';
import { onWsMessage, onWsOpen } from './ws';

let statuses: Record<string, TerminalStatus> = {};
const subs = new Set<() => void>();
let wired = false;

function emit(): void {
  for (const s of subs) s();
}

function set(next: Record<string, TerminalStatus>): void {
  statuses = next;
  emit();
}

export async function refreshStatuses(): Promise<void> {
  try {
    const list = await api<TerminalStatus[]>('/api/terminals/status');
    set(Object.fromEntries(list.map((s) => [s.ptyId, s])));
  } catch { /* server down; WS reconnect will retry */ }
}

export function wireStatusStore(): void {
  if (wired) return;
  wired = true;
  onWsMessage((msg) => {
    if (msg.type === 'terminal.status' && msg['status']) {
      const s = msg['status'] as TerminalStatus;
      set({ ...statuses, [s.ptyId]: s });
    } else if ((msg.type === 'terminal.removed' || msg.type === 'pty.exited') && typeof msg['ptyId'] === 'string') {
      const { [msg['ptyId'] as string]: _gone, ...rest } = statuses;
      set(rest);
    }
  });
  onWsOpen(() => { void refreshStatuses(); });
}

export function getStatuses(): Record<string, TerminalStatus> {
  return statuses;
}

export function useStatuses(): Record<string, TerminalStatus> {
  return useSyncExternalStore(
    (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    () => statuses,
  );
}

/** Most urgent state wins for a project dot. */
const RANK: Record<TerminalState, number> = { waiting: 5, done: 4, working: 3, starting: 2, idle: 1, ended: 0 };

export function projectState(all: Record<string, TerminalStatus>, projectId: string): TerminalStatus | null {
  let best: TerminalStatus | null = null;
  for (const s of Object.values(all)) {
    if (s.projectId !== projectId) continue;
    // done that was already seen counts as idle
    if (!best || rankOf(s) > rankOf(best)) best = s;
  }
  return best;
}

function rankOf(s: TerminalStatus): number {
  if (s.state === 'done' && s.seen) return RANK.idle;
  return RANK[s.state];
}

export function stateLabel(s: TerminalStatus | null): string {
  if (!s) return '';
  switch (s.state) {
    case 'starting': return '시작 중';
    case 'idle': return '대기';
    case 'working': return '작업중';
    case 'waiting': return s.waitReason === 'permission' ? '권한대기' : '입력대기';
    case 'done': return s.seen ? '대기' : '완료';
    case 'ended': return '종료';
  }
}

/** Tailwind classes for the status dot. */
export function dotClass(s: TerminalStatus | null): string {
  if (!s) return 'border border-zinc-600';
  switch (s.state) {
    case 'waiting': return 'bg-red-400';
    case 'done': return s.seen ? 'border border-zinc-500' : 'bg-emerald-400';
    case 'working': return 'bg-amber-500';
    case 'starting': return 'bg-zinc-500 animate-pulse';
    case 'idle': return 'border border-zinc-500';
    case 'ended': return 'bg-zinc-700';
  }
}

export function textClass(s: TerminalStatus | null): string {
  if (!s) return 'text-zinc-500';
  switch (s.state) {
    case 'waiting': return 'text-red-300';
    case 'done': return s.seen ? 'text-zinc-500' : 'text-emerald-300';
    case 'working': return 'text-amber-300';
    default: return 'text-zinc-500';
  }
}

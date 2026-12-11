/**
 * Office screen: one living-scene character per terminal.
 * Pure helpers (status mapping, seat assignment) plus the remembered seats.
 */
import type { TerminalStatus } from '@ai-office/shared';
import type { AgentStatus } from '../components/office/living-scene/scene-engine';

/** Seats 1..10 are the built-in characters; higher seats get an added character. */
export const BUILTIN_SEATS = 10;

export function agentIdOf(seat: number): string {
  return `term-${seat}`;
}

/**
 * App terminal state → what the character does. An open terminal that is not
 * busy is 'queued' (coffee, sofa; tag '대기') so its name tag stays visible;
 * 'idle' clears the tag and is only for a seat that has no terminal.
 */
export function sceneStatus(s: TerminalStatus): AgentStatus {
  switch (s.state) {
    case 'working': return 'running';
    case 'waiting': return 'waiting_input';
    case 'done': return s.seen ? 'queued' : 'success';
    case 'ended': return 'idle';
    default: return 'queued';
  }
}

/** Waiting first, then working, finished, the rest; then by seat. */
export function urgency(s: TerminalStatus): number {
  switch (s.state) {
    case 'waiting': return 0;
    case 'working': return 1;
    case 'done': return s.seen ? 3 : 2;
    case 'starting': return 3;
    default: return 4;
  }
}

/**
 * Give every live terminal a seat. Terminals keep their remembered seat; new
 * ones take the lowest free seat, in project/tab order so it is predictable.
 */
export function assignSeats(
  terminals: Pick<TerminalStatus, 'ptyId' | 'projectId' | 'index'>[],
  remembered: Record<string, number>,
  /** Seats kept for terminals that exist but are not shown (project filter); never handed out. */
  reserved: ReadonlySet<number> = new Set(),
): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>(reserved);
  for (const t of terminals) {
    const seat = remembered[t.ptyId];
    if (seat !== undefined && seat >= 1 && !used.has(seat)) {
      out[t.ptyId] = seat;
      used.add(seat);
    }
  }
  const fresh = terminals
    .filter((t) => out[t.ptyId] === undefined)
    .sort((a, b) => a.projectId.localeCompare(b.projectId) || a.index - b.index);
  let next = 1;
  for (const t of fresh) {
    while (used.has(next)) next++;
    out[t.ptyId] = next;
    used.add(next);
  }
  return out;
}

const SEATS_KEY = 'ai-office:office:seats';

export function loadSeats(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SEATS_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as unknown;
    if (!p || typeof p !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(p)) if (typeof v === 'number' && Number.isInteger(v) && v >= 1) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

export function saveSeats(seats: Record<string, number>): void {
  try { localStorage.setItem(SEATS_KEY, JSON.stringify(seats)); } catch { /* ignore */ }
}

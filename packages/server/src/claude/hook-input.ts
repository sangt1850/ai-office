/**
 * Parser for Claude Code hook stdin payloads (verified on Claude Code 2.1.332,
 * samples in fixtures/hooks). Everything Claude Code sends is untrusted:
 * known fields are validated, unknown fields are kept in `raw`.
 */
import { z } from 'zod';
import { maskSecretsDeep } from '../core/secret-mask.js';

const CommonSchema = z.object({
  hook_event_name: z.string(),
  session_id: z.string().optional(),
  transcript_path: z.string().optional(),
  cwd: z.string().optional(),
}).passthrough();

export type HookEventName =
  | 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUse'
  | 'Notification' | 'Stop' | 'SubagentStop' | 'SessionEnd' | 'PreCompact';

export interface ParsedHookInput {
  event: string;
  sessionId: string | null;
  transcriptPath: string | null;
  cwd: string | null;
  /** Notification only: permission_prompt | idle_prompt | ... */
  notificationType: string | null;
  message: string | null;
  toolName: string | null;
  /** SessionStart: startup | resume | clear | compact */
  source: string | null;
  /** SessionEnd reason */
  reason: string | null;
  raw: Record<string, unknown>;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

export function parseHookInput(input: unknown): ParsedHookInput | null {
  const r = CommonSchema.safeParse(input);
  if (!r.success) return null;
  const d = r.data as Record<string, unknown>;
  return {
    event: String(d['hook_event_name']),
    sessionId: str(d['session_id']),
    transcriptPath: str(d['transcript_path']),
    cwd: str(d['cwd']),
    notificationType: str(d['notification_type']),
    message: str(d['message']),
    toolName: str(d['tool_name']),
    source: str(d['source']),
    reason: str(d['reason']),
    raw: d,
  };
}

const MAX_FIELD = 2000;

/** Identifiers the status logic reads back; never rewritten by masking. */
const ID_FIELDS = new Set(['hook_event_name', 'session_id', 'transcript_path', 'cwd', 'notification_type', 'tool_name', 'source', 'reason', 'permission_mode']);

function clip(v: string, max: number): string {
  return v.length > max ? v.slice(0, max) + '…' : v;
}

/**
 * Reduce a payload before storing it: drop tool output (can be huge or contain
 * secrets), mask credentials in every string (tool_input commands, prompts…;
 * ARCHITECTURE 13) and truncate long strings. Hook events are metadata; the
 * transcript stays the source of truth for content.
 */
export function compactPayload(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, rawValue] of Object.entries(raw)) {
    if (k === 'tool_response') continue;
    const v = ID_FIELDS.has(k) ? rawValue : maskSecretsDeep(rawValue);
    if (k === 'last_assistant_message' || k === 'prompt') {
      out[k] = typeof v === 'string' ? v.slice(0, 500) : v;
      continue;
    }
    if (typeof v === 'string') out[k] = clip(v, MAX_FIELD);
    else if (v && typeof v === 'object') {
      const json = JSON.stringify(v);
      out[k] = json.length > MAX_FIELD ? clip(json, MAX_FIELD) : v;
    } else out[k] = v;
  }
  return out;
}

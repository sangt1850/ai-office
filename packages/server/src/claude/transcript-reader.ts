/**
 * Transcript analysis (verified on Claude Code 2.1.332, see docs/poc.md):
 *  - assistant lines: message.{id, model, content[], usage}; one content part per line, the
 *    same message id repeats across lines → dedupe usage by id
 *  - user lines: prompt text, or content[] with tool_result {tool_use_id, content, is_error};
 *    a denied tool has `toolDenialKind` ("permission-rule" | "interrupted" | …) on the line
 *  - system lines: compact_boundary, turn_duration {durationMs}, stop_hook_summary
 *    {preventedContinuation, hookInfos[{command}], hookErrors[], failedHookErrorIndexes[]}, api_error
 *  - attachment lines: attachment.type "hook_non_blocking_error" {hookEvent, command, stderr, exitCode}
 *    = a configured hook command that crashed (not an intentional block)
 *  - subagents: <session>/subagents/agent-*.jsonl (and Task/Agent tool uses in the main file)
 * Unknown line types are counted, never dropped silently.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { z } from 'zod';

export type TimelineKind = 'prompt' | 'text' | 'tool' | 'compact' | 'api_error' | 'turn_end' | 'gate' | 'hook_error';

export interface TimelineItem {
  kind: TimelineKind;
  at: string | null;
  text: string;
  /** tool only */
  tool?: string;
  toolUseId?: string;
  isError?: boolean;
  denial?: string | null;
  durationMs?: number | null;
  subagent?: boolean;
  result?: string;
  /** hook_error only: the failing hook command and its event */
  command?: string;
  hookEvent?: string;
}

export interface SessionStats {
  sessionId: string;
  firstPrompt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number;
  models: string[];
  turns: number;
  tokens: { input: number; cacheRead: number; cacheWrite: number; output: number; total: number };
  toolCalls: number;
  toolErrors: number;
  denials: number;
  compactions: number;
  apiErrors: number;
  gateBlocks: number;
  hookErrors: number;
  subagentCalls: number;
  subagentFiles: number;
  tools: Record<string, number>;
  filesRead: Array<{ path: string; count: number }>;
  agentsUsed: Record<string, { count: number; last: string | null }>;
  skillsUsed: Record<string, { count: number; last: string | null }>;
  unknownTypes: Record<string, number>;
}

const KNOWN_TYPES = new Set([
  'user', 'assistant', 'system', 'progress', 'file-history-snapshot', 'file-history-delta', 'queue-operation', 'last-prompt',
  'mode', 'permission-mode', 'session-owner', 'atis-latch', 'attachment', 'api-request-shape', 'api-request-blob', 'api-request',
  'tools-used', 'ai-title', 'artifact-comment-monitor', 'artifact-autoreact-ledger', 'frame-link', 'agent-name', 'summary',
]);

const SUBAGENT_TOOLS = new Set(['Task', 'Agent']);

const HookErrorAttachment = z.object({
  type: z.literal('hook_non_blocking_error'),
  hookEvent: z.string().optional(),
  hookName: z.string().optional(),
  command: z.string(),
  stderr: z.string().optional(),
  exitCode: z.number().optional(),
}).passthrough();

const StopHookSummary = z.object({
  hookInfos: z.array(z.object({ command: z.string().optional() }).passthrough()).optional(),
  hookErrors: z.array(z.string()).optional(),
  failedHookErrorIndexes: z.array(z.number()).optional(),
}).passthrough();

/** First line of a hook's stderr that says what went wrong. */
export function hookErrorLine(stderr: string): string {
  const lines = stderr.replace(/^Failed with non-blocking status code:\s*/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => /error|cannot|not found|failed|denied|ENOENT|오류|실패/i.test(l) && !/^at\s/.test(l)) ?? lines[0] ?? '';
}

function short(v: unknown, n: number): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? '');
  return s.length > n ? s.slice(0, n) + '…' : s;
}

function toolSummary(name: string, input: Record<string, unknown> | undefined): string {
  if (!input) return name;
  const pick = input['file_path'] ?? input['command'] ?? input['pattern'] ?? input['url'] ?? input['description'] ?? input['prompt'] ?? input['query'] ?? input['skill'];
  return pick ? `${name} ${short(pick, 160)}` : name;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (p && typeof p === 'object' && typeof (p as Record<string, unknown>)['text'] === 'string' ? (p as Record<string, unknown>)['text'] : '')).join('\n');
  return '';
}

function promptOf(o: Record<string, unknown>): string | null {
  if (o['isMeta'] === true || o['isCompactSummary'] === true) return null;
  const msg = o['message'] as Record<string, unknown> | undefined;
  const c = msg?.['content'];
  let t: string | null = null;
  if (typeof c === 'string') t = c;
  else if (Array.isArray(c)) {
    for (const p of c) {
      const pp = p as Record<string, unknown>;
      if (pp['type'] === 'tool_result') return null;
      if (pp['type'] === 'text' && typeof pp['text'] === 'string') { t = pp['text'] as string; break; }
    }
  }
  if (!t) return null;
  const trimmed = t.trim();
  if (!trimmed || trimmed.startsWith('<')) return null;
  return trimmed;
}

const COMMAND_NAME = /<command-name>\/?([A-Za-z0-9._:-]{1,80})<\/command-name>/;

/** `/name` when this user line is a slash command the user typed. */
export function commandNameOf(o: Record<string, unknown>): string | null {
  const msg = o['message'] as Record<string, unknown> | undefined;
  const c = msg?.['content'];
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p as Record<string, unknown>)['text']).filter((t): t is string => typeof t === 'string').join('\n') : '';
  const m = COMMAND_NAME.exec(text);
  return m ? m[1]! : null;
}

export interface ParseResult { stats: SessionStats; timeline: TimelineItem[]; tools: Map<string, { name: string; input: unknown; result: string; isError: boolean; denial: string | null }> }

/** Stream a transcript file. `keepDetail` keeps full tool input/result for one lookup. */
export async function parseTranscript(file: string, opts: { timelineLimit?: number; keepDetail?: string } = {}): Promise<ParseResult> {
  const sessionId = path.basename(file, '.jsonl');
  const stats: SessionStats = {
    sessionId, firstPrompt: null, startedAt: null, endedAt: null, durationMs: 0, models: [], turns: 0,
    tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 },
    toolCalls: 0, toolErrors: 0, denials: 0, compactions: 0, apiErrors: 0, gateBlocks: 0, hookErrors: 0, subagentCalls: 0, subagentFiles: 0,
    tools: {}, filesRead: [], agentsUsed: {}, skillsUsed: {}, unknownTypes: {},
  };
  const timeline: TimelineItem[] = [];
  const toolItems = new Map<string, TimelineItem>();
  const toolStart = new Map<string, number>();
  const usageById = new Map<string, Record<string, unknown>>();
  const models = new Set<string>();
  const reads = new Map<string, number>();
  const details: ParseResult['tools'] = new Map();
  const limit = opts.timelineLimit ?? 3000;
  const push = (i: TimelineItem) => { if (timeline.length < limit) timeline.push(i); };

  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf-8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(line) as Record<string, unknown>; } catch { stats.unknownTypes['(invalid json)'] = (stats.unknownTypes['(invalid json)'] ?? 0) + 1; continue; }
    const type = String(o['type'] ?? '');
    const at = typeof o['timestamp'] === 'string' ? o['timestamp'] as string : null;
    if (at) {
      if (!stats.startedAt) stats.startedAt = at;
      stats.endedAt = at;
    }
    if (!KNOWN_TYPES.has(type)) { stats.unknownTypes[type] = (stats.unknownTypes[type] ?? 0) + 1; continue; }

    if (type === 'user') {
      // A slash command typed by the user (`/commit-msg`) is recorded as <command-name>; count it like a skill call
      const typed = commandNameOf(o);
      if (typed) {
        const s = stats.skillsUsed[typed] ?? { count: 0, last: null };
        stats.skillsUsed[typed] = { count: s.count + 1, last: at ?? s.last };
      }
      const p = promptOf(o);
      if (p) {
        stats.turns++;
        if (!stats.firstPrompt) stats.firstPrompt = p.slice(0, 200);
        push({ kind: 'prompt', at, text: short(p, 400) });
        continue;
      }
      const c = (o['message'] as Record<string, unknown> | undefined)?.['content'];
      if (!Array.isArray(c)) continue;
      const denial = typeof o['toolDenialKind'] === 'string' ? o['toolDenialKind'] as string : null;
      for (const part of c as Array<Record<string, unknown>>) {
        if (part['type'] !== 'tool_result') continue;
        const id = String(part['tool_use_id'] ?? '');
        const isError = part['is_error'] === true;
        const text = resultText(part['content']);
        if (isError) stats.toolErrors++;
        if (denial) stats.denials++;
        const item = toolItems.get(id);
        if (item) {
          item.isError = isError;
          item.denial = denial;
          item.result = short(text, 300);
          const started = toolStart.get(id);
          if (started && at) item.durationMs = Math.max(0, new Date(at).getTime() - started);
        }
        const d = details.get(id);
        if (d) { d.result = text.slice(0, 20000); d.isError = isError; d.denial = denial; }
      }
      continue;
    }

    if (type === 'assistant') {
      const msg = (o['message'] ?? {}) as Record<string, unknown>;
      if (typeof msg['model'] === 'string' && !(msg['model'] as string).startsWith('<')) models.add(msg['model'] as string);
      const id = typeof msg['id'] === 'string' ? msg['id'] as string : null;
      if (id && msg['usage'] && typeof msg['usage'] === 'object') usageById.set(id, msg['usage'] as Record<string, unknown>);
      if (o['isApiErrorMessage'] === true) { stats.apiErrors++; push({ kind: 'api_error', at, text: 'API 오류' }); }
      const content = Array.isArray(msg['content']) ? msg['content'] as Array<Record<string, unknown>> : [];
      for (const part of content) {
        if (part['type'] === 'text' && typeof part['text'] === 'string' && (part['text'] as string).trim()) {
          push({ kind: 'text', at, text: short(part['text'], 300) });
        } else if (part['type'] === 'tool_use') {
          const name = String(part['name'] ?? 'tool');
          const tid = String(part['id'] ?? '');
          const input = part['input'] as Record<string, unknown> | undefined;
          stats.toolCalls++;
          stats.tools[name] = (stats.tools[name] ?? 0) + 1;
          const sub = SUBAGENT_TOOLS.has(name);
          if (sub) {
            stats.subagentCalls++;
            const agent = String(input?.['subagent_type'] ?? input?.['agent'] ?? 'general-purpose');
            const a = stats.agentsUsed[agent] ?? { count: 0, last: null };
            stats.agentsUsed[agent] = { count: a.count + 1, last: at ?? a.last };
          }
          if (name === 'Skill') {
            const skill = String(input?.['skill'] ?? input?.['name'] ?? '?');
            const s = stats.skillsUsed[skill] ?? { count: 0, last: null };
            stats.skillsUsed[skill] = { count: s.count + 1, last: at ?? s.last };
          }
          if (name === 'Read' && typeof input?.['file_path'] === 'string') {
            const fp = (input['file_path'] as string).replace(/\\/g, '/');
            reads.set(fp, (reads.get(fp) ?? 0) + 1);
          }
          const item: TimelineItem = { kind: 'tool', at, text: toolSummary(name, input), tool: name, toolUseId: tid, isError: false, denial: null, durationMs: null, subagent: sub };
          toolItems.set(tid, item);
          if (at) toolStart.set(tid, new Date(at).getTime());
          push(item);
          if (!opts.keepDetail || opts.keepDetail === tid) details.set(tid, { name, input, result: '', isError: false, denial: null });
        }
      }
      continue;
    }

    if (type === 'attachment') {
      const a = HookErrorAttachment.safeParse(o['attachment']);
      if (a.success) {
        stats.hookErrors++;
        const ev = a.data.hookEvent ?? a.data.hookName ?? '';
        push({ kind: 'hook_error', at, text: `${ev} 훅 실패: ${short(hookErrorLine(a.data.stderr ?? ''), 200)}`, command: a.data.command, hookEvent: ev });
      }
      continue;
    }

    if (type === 'system') {
      const st = String(o['subtype'] ?? '');
      if (st === 'stop_hook_summary') {
        const s = StopHookSummary.safeParse(o);
        if (s.success) {
          (s.data.failedHookErrorIndexes ?? []).forEach((idx, k) => {
            const command = s.data.hookInfos?.[idx]?.command;
            if (!command) return;
            stats.hookErrors++;
            push({ kind: 'hook_error', at, text: `Stop 훅 실패: ${short(hookErrorLine(s.data.hookErrors?.[k] ?? ''), 200)}`, command, hookEvent: 'Stop' });
          });
        }
      }
      if (st === 'compact_boundary') { stats.compactions++; push({ kind: 'compact', at, text: '대화 압축 (compaction)' }); }
      else if (st === 'turn_duration') { push({ kind: 'turn_end', at, text: '턴 종료', durationMs: Number(o['durationMs'] ?? 0) || null }); }
      else if (st === 'stop_hook_summary' && o['preventedContinuation'] === true) { stats.gateBlocks++; push({ kind: 'gate', at, text: 'Stop 훅이 종료를 막음' }); }
      else if (st === 'api_error') { stats.apiErrors++; push({ kind: 'api_error', at, text: short(o['error'] ?? 'API 오류', 200) }); }
    }
  }

  for (const u of usageById.values()) {
    const n = (k: string) => (typeof u[k] === 'number' ? u[k] as number : 0);
    stats.tokens.input += n('input_tokens');
    stats.tokens.cacheRead += n('cache_read_input_tokens');
    stats.tokens.cacheWrite += n('cache_creation_input_tokens');
    stats.tokens.output += n('output_tokens');
  }
  const t = stats.tokens;
  t.total = t.input + t.cacheRead + t.cacheWrite + t.output;
  stats.models = [...models];
  stats.filesRead = [...reads.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([p, count]) => ({ path: p, count }));
  if (stats.startedAt && stats.endedAt) stats.durationMs = Math.max(0, new Date(stats.endedAt).getTime() - new Date(stats.startedAt).getTime());
  const subDir = path.join(path.dirname(file), sessionId, 'subagents');
  // agent-acompact-* files are compaction workers, not subagents the user's Claude delegated to
  try { stats.subagentFiles = fs.readdirSync(subDir).filter((f) => f.endsWith('.jsonl') && !f.startsWith('agent-acompact')).length; } catch { /* none */ }
  return { stats, timeline, tools: details };
}

/** Memoized stats keyed by (file, size, mtime). */
const cache = new Map<string, { size: number; mtime: number; stats: SessionStats }>();

export async function statsFor(file: string): Promise<SessionStats> {
  const st = fs.statSync(file);
  const c = cache.get(file);
  if (c && c.size === st.size && c.mtime === st.mtimeMs) return c.stats;
  const { stats } = await parseTranscript(file, { timelineLimit: 0, keepDetail: '__none__' });
  cache.set(file, { size: st.size, mtime: st.mtimeMs, stats });
  return stats;
}

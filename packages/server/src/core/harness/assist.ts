/**
 * "Claude에게 수정 요청": a conversation that only edits a draft.
 * Each turn is a oneshot with no tools in an empty temp folder; the reply must
 * be JSON {"reply": string, "draft": string|null}. Files are never written here.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import { loadConfig } from '../../config.js';
import { runOneshot, NO_TOOLS, NO_WRITE_TOOLS, READ_TOOLS, readRulesFor } from '../../claude/runner.js';
import { getProjectAccountEnv } from '../account-service.js';
import type { HarnessKind } from './files.js';

export const AssistReplySchema = z.object({
  reply: z.string(),
  draft: z.string().nullable(),
});
export type AssistReply = z.infer<typeof AssistReplySchema>;

export interface AssistMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  draft: string | null;
  draftVersion: number | null;
  at: string;
}

const KIND_GUIDE: Record<HarnessKind, string> = {
  memory: 'This is a Claude Code memory file (CLAUDE.md). It is loaded into every session, so keep it short: one-line rules, commands, structure. Use the existing headings and language.',
  skill: 'This is a Claude Code skill (SKILL.md): YAML frontmatter (name, description) followed by step-by-step instructions.',
  'skill-file': 'This is a supporting file inside a Claude Code skill folder (referenced from its SKILL.md). Keep its format and language.',
  command: 'This is a Claude Code custom slash command (.claude/commands/<name>.md): optional YAML frontmatter (description, argument-hint, allowed-tools, model) followed by the prompt that runs when the user types /<name>. $ARGUMENTS is replaced with what the user typed after the command. Keep the existing language.',
  settings: 'This is a Claude Code settings JSON file. Keep it valid JSON and keep every key you were not asked to change.',
  mcp: 'This is a .mcp.json file. Keep it valid JSON.',
};

export function buildAssistPrompt(input: {
  kind: HarnessKind;
  fileLabel: string;
  current: string;
  draft: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  message: string;
  context?: string;
  /** Folders Claude may read (Read/Glob/Grep only) */
  readDirs?: string[];
}): string {
  const hist = input.history.slice(-10).map((m) => `${m.role === 'user' ? 'USER' : 'ASSISTANT'}: ${m.text}`).join('\n');
  return [
    'You help a developer edit one Claude Code harness file.',
    input.readDirs?.length
      ? `You may READ files with Read, Glob and Grep, but only under these folders: ${input.readDirs.join(' ; ')}. Read what the user refers to before drafting. You cannot write or run anything and must not claim to have changed any file.`
      : 'You cannot use tools and must not claim to have changed any file.',
    KIND_GUIDE[input.kind],
    'Reply in the same language the user writes in (usually Korean).',
    'Return ONLY a JSON object, no code fences: {"reply": "<short answer to the user>", "draft": "<the full new file content>" or null if no change is needed}.',
    'The draft must be the complete file, not a diff. Change only what the user asked for.',
    '',
    `FILE: ${input.fileLabel}`,
    input.context ? `CONTEXT:\n${input.context}\n` : '',
    '--- CURRENT FILE ON DISK ---',
    input.current || '(empty / new file)',
    '--- CURRENT DRAFT ---',
    input.draft || '(empty)',
    '--- CONVERSATION SO FAR ---',
    hist || '(none)',
    '--- NEW USER MESSAGE ---',
    input.message,
  ].join('\n');
}

/** Pull the JSON object out of a model reply (tolerates code fences / text around it). */
export function parseAssistReply(text: string): AssistReply | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const r = AssistReplySchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export function threadMessages(threadKey: string): AssistMessage[] {
  return getDb().prepare(`SELECT * FROM proposal_message WHERE thread_key = ? ORDER BY id`).all(threadKey).map((r) => ({
    id: Number(r['id']),
    role: r['role'] as 'user' | 'assistant',
    text: r['text'] as string,
    draft: (r['draft'] as string | null) ?? null,
    draftVersion: r['draft_version'] === null ? null : Number(r['draft_version']),
    at: r['at'] as string,
  }));
}

export function clearThread(threadKey: string): void {
  getDb().prepare(`DELETE FROM proposal_message WHERE thread_key = ?`).run(threadKey);
}

function addMessage(threadKey: string, role: 'user' | 'assistant', text: string, draft: string | null, version: number | null): void {
  getDb().prepare(`INSERT INTO proposal_message (thread_key, role, text, draft, draft_version) VALUES (?, ?, ?, ?, ?)`).run(threadKey, role, text, draft, version);
}

export type Runner = (prompt: string, opts: { model: string; env: Record<string, string>; readDirs?: string[] }) => Promise<string>;

const defaultRunner: Runner = async (prompt, opts) => {
  // An empty temp folder as cwd: no project CLAUDE.md, settings or hooks are loaded
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-assist-'));
  try {
    // Read-only mode: only Read/Glob/Grep exist, only under the given folders.
    // The user's own settings are not loaded (they may allow Read everywhere), and
    // dontAsk turns every other permission request into a denial.
    const read = opts.readDirs?.length
      ? {
        maxTurns: 25, tools: READ_TOOLS, allowedTools: opts.readDirs.flatMap(readRulesFor), addDirs: opts.readDirs,
        noMcp: true, settingSources: 'local', permissionMode: 'dontAsk', disallowedTools: NO_WRITE_TOOLS, timeoutMs: 300_000,
      }
      : { maxTurns: 1, disallowedTools: NO_TOOLS, timeoutMs: 120_000 };
    const r = await runOneshot({ prompt, cwd: dir, model: opts.model, env: opts.env, ...read });
    return r.text;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
};

let runner: Runner = defaultRunner;
/** Tests replace the model call. */
export function setAssistRunner(r: Runner | null): void { runner = r ?? defaultRunner; }

/** Call the model through the (test-replaceable) runner. */
export function callModel(prompt: string, opts: { model?: string; projectId?: string | null } = {}): Promise<string> {
  const model = opts.model ?? loadConfig().claude.oneshotModel;
  const env = opts.projectId ? getProjectAccountEnv(opts.projectId) : {};
  return runner(prompt, { model, env });
}

/** Model call that may read the given folders (read-only), through the same test-replaceable runner. */
export function callModelReadOnly(prompt: string, opts: { model?: string; projectId?: string | null; readDirs?: string[] }): Promise<string> {
  const model = opts.model ?? loadConfig().claude.oneshotModel;
  const env = opts.projectId ? getProjectAccountEnv(opts.projectId) : {};
  return runner(prompt, { model, env, readDirs: opts.readDirs });
}

/** Append a plain message to a conversation thread (no draft). */
export function appendThreadMessage(threadKey: string, role: 'user' | 'assistant', text: string): void {
  addMessage(threadKey, role, text, null, null);
}

export async function assistTurn(input: {
  threadKey: string;
  projectId: string | null;
  kind: HarnessKind;
  fileLabel: string;
  current: string;
  draft: string;
  message: string;
  model?: string;
  context?: string;
  readDirs?: string[];
}): Promise<{ reply: string; draft: string | null; draftVersion: number | null; messages: AssistMessage[] }> {
  const history = threadMessages(input.threadKey).map((m) => ({ role: m.role, text: m.text }));
  const lastVersion = threadMessages(input.threadKey).reduce((v, m) => Math.max(v, m.draftVersion ?? 0), 0);
  addMessage(input.threadKey, 'user', input.message, null, null);
  const prompt = buildAssistPrompt({ ...input, history });
  const model = input.model ?? loadConfig().claude.oneshotModel;
  const env = input.projectId ? getProjectAccountEnv(input.projectId) : {};
  let raw = '';
  try {
    raw = await runner(prompt, { model, env, readDirs: input.readDirs });
  } catch (err) {
    const msg = `Claude 호출에 실패했습니다: ${(err as Error).message}`;
    addMessage(input.threadKey, 'assistant', msg, null, null);
    return { reply: msg, draft: null, draftVersion: null, messages: threadMessages(input.threadKey) };
  }
  const parsed = parseAssistReply(raw);
  if (!parsed) {
    const msg = raw.trim() ? `응답 형식을 읽지 못해 초안은 그대로 두었습니다. 원문: ${raw.trim().slice(0, 400)}` : 'Claude가 빈 응답을 보냈습니다. 다시 시도해 주세요.';
    addMessage(input.threadKey, 'assistant', msg, null, null);
    return { reply: msg, draft: null, draftVersion: null, messages: threadMessages(input.threadKey) };
  }
  const changed = parsed.draft !== null && parsed.draft !== input.draft;
  const version = changed ? lastVersion + 1 : null;
  addMessage(input.threadKey, 'assistant', parsed.reply, changed ? parsed.draft : null, version);
  return { reply: parsed.reply, draft: changed ? parsed.draft : null, draftVersion: version, messages: threadMessages(input.threadKey) };
}

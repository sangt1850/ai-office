/**
 * Claude Code transcript files (verified on 2.1.332):
 *   <configDir>/projects/<encoded cwd>/<sessionId>.jsonl
 * The folder name replaces every character that is not [A-Za-z0-9] with '-'.
 * Each line is a JSON object; user prompts are `type: "user"` lines whose
 * message.content is a string (or an array with a text part).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function encodeProjectDir(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

export function defaultClaudeConfigDir(): string {
  return path.join(os.homedir(), '.claude');
}

export function transcriptDir(configDir: string, cwd: string): string {
  // Claude Code uses the native path form (C:\x\y on Windows). '/' and '\' both encode to '-'.
  const native = process.platform === 'win32' ? cwd.replace(/\//g, '\\') : cwd;
  return path.join(configDir, 'projects', encodeProjectDir(native));
}

export interface TranscriptHead {
  firstPrompt: string | null;
  startedAt: string | null;
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSessionId(s: string): boolean {
  return SESSION_ID.test(s);
}

function promptText(content: unknown): string | null {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    for (const part of content) {
      if (part && typeof part === 'object' && (part as Record<string, unknown>)['type'] === 'text') {
        const t = (part as Record<string, unknown>)['text'];
        if (typeof t === 'string') return t;
      }
    }
  }
  return null;
}

/** Read only the start of a transcript to find the first real user prompt. */
export function readTranscriptHead(file: string, maxBytes = 256 * 1024): TranscriptHead {
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(maxBytes);
      const n = fs.readSync(fd, buf, 0, maxBytes, 0);
      text = buf.subarray(0, n).toString('utf-8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return { firstPrompt: null, startedAt: null };
  }
  let startedAt: string | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    if (!startedAt && typeof o['timestamp'] === 'string') startedAt = o['timestamp'];
    if (o['type'] !== 'user' || o['isMeta'] === true || o['isSidechain'] === true) continue;
    const msg = o['message'] as Record<string, unknown> | undefined;
    const t = promptText(msg?.['content']);
    if (!t) continue;
    const trimmed = t.trim();
    // Skip command wrappers and system-injected content
    if (!trimmed || trimmed.startsWith('<')) continue;
    return { firstPrompt: trimmed.slice(0, 200), startedAt: (o['timestamp'] as string | undefined) ?? startedAt };
  }
  return { firstPrompt: null, startedAt };
}

export interface TranscriptFile {
  sessionId: string;
  file: string;
  sizeBytes: number;
  mtime: Date;
}

export function listTranscripts(dir: string): TranscriptFile[] {
  if (!fs.existsSync(dir)) return [];
  const out: TranscriptFile[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.jsonl')) continue;
    const id = name.slice(0, -'.jsonl'.length);
    if (!isSessionId(id)) continue;
    const file = path.join(dir, name);
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) continue;
      out.push({ sessionId: id, file, sizeBytes: st.size, mtime: st.mtime });
    } catch { /* vanished */ }
  }
  return out.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
}

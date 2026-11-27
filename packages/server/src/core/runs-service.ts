import path from 'node:path';
import fs from 'node:fs';
import { getProject } from './project-service.js';
import { projectConfigDir } from './session-service.js';
import { statusService } from './status-service.js';
import { getDb } from '../db/index.js';
import { listTranscripts, transcriptDir, isSessionId } from '../claude/transcript.js';
import { parseTranscript, statsFor, type SessionStats } from '../claude/transcript-reader.js';

export interface RunSummary extends SessionStats { updatedAt: string; sizeBytes: number; openIn: string | null }

export interface RunsOverview {
  sessions: RunSummary[];
  week: { sessions: number; tokens: number; toolCalls: number; toolErrors: number; errorRate: number; denials: number; compactions: number; permissionPrompts: number };
}

function dirFor(projectId: string): string {
  const p = getProject(projectId);
  if (!p) throw Object.assign(new Error('Project not found'), { status: 404 });
  return transcriptDir(projectConfigDir(projectId), p.rootPath);
}

export async function runsOverview(projectId: string, opts: { limit?: number; days?: number } = {}): Promise<RunsOverview> {
  const dir = dirFor(projectId);
  const days = opts.days ?? 30;
  const since = Date.now() - days * 86400_000;
  const files = listTranscripts(dir).filter((t) => t.mtime.getTime() >= since).slice(0, opts.limit ?? 40);
  const open = new Map(statusService.list(projectId).filter((s) => s.sessionId).map((s) => [s.sessionId!, s.ptyId]));
  const sessions: RunSummary[] = [];
  for (const f of files) {
    const s = await statsFor(f.file);
    sessions.push({ ...s, updatedAt: f.mtime.toISOString(), sizeBytes: f.sizeBytes, openIn: open.get(f.sessionId) ?? null });
  }
  const weekAgo = Date.now() - 7 * 86400_000;
  const week = sessions.filter((s) => new Date(s.updatedAt).getTime() >= weekAgo);
  const sum = (k: (s: RunSummary) => number) => week.reduce((n, s) => n + k(s), 0);
  const toolCalls = sum((s) => s.toolCalls);
  const toolErrors = sum((s) => s.toolErrors);
  const prompts = getDb().prepare(`SELECT COUNT(*) AS n FROM hook_event WHERE project_id = ? AND event = 'Notification' AND detail = 'permission_prompt' AND at >= datetime('now', '-7 days')`).get(projectId);
  return {
    sessions,
    week: {
      sessions: week.length,
      tokens: sum((s) => s.tokens.total),
      toolCalls,
      toolErrors,
      errorRate: toolCalls ? toolErrors / toolCalls : 0,
      denials: sum((s) => s.denials),
      compactions: sum((s) => s.compactions),
      permissionPrompts: Number(prompts?.['n'] ?? 0),
    },
  };
}

function fileFor(projectId: string, sessionId: string): string {
  if (!isSessionId(sessionId)) throw Object.assign(new Error('Invalid session id'), { status: 400 });
  const f = path.join(dirFor(projectId), `${sessionId}.jsonl`);
  if (!fs.existsSync(f)) throw Object.assign(new Error('Session not found'), { status: 404 });
  return f;
}

export async function runDetail(projectId: string, sessionId: string) {
  const { stats, timeline } = await parseTranscript(fileFor(projectId, sessionId), { timelineLimit: 3000, keepDetail: '__none__' });
  return { stats, timeline, truncated: timeline.length >= 3000 };
}

export async function toolDetail(projectId: string, sessionId: string, toolUseId: string) {
  const { tools } = await parseTranscript(fileFor(projectId, sessionId), { timelineLimit: 0, keepDetail: toolUseId });
  const d = tools.get(toolUseId);
  if (!d) throw Object.assign(new Error('Tool call not found'), { status: 404 });
  const input = JSON.stringify(d.input ?? {}, null, 2);
  return { name: d.name, input: input.length > 20000 ? input.slice(0, 20000) + '\n…' : input, result: d.result, isError: d.isError, denial: d.denial };
}

/** Usage of agents/skills across recent sessions (for harness screens). */
export async function harnessUsage(projectId: string, days = 30) {
  const { sessions, week } = await runsOverview(projectId, { days, limit: 200 });
  const agents: Record<string, { count: number; last: string | null }> = {};
  const skills: Record<string, { count: number; last: string | null }> = {};
  const merge = (into: typeof agents, from: typeof agents) => {
    for (const [k, v] of Object.entries(from)) {
      const cur = into[k] ?? { count: 0, last: null };
      into[k] = { count: cur.count + v.count, last: !cur.last || (v.last && v.last > cur.last) ? v.last : cur.last };
    }
  };
  for (const s of sessions) { merge(agents, s.agentsUsed); merge(skills, s.skillsUsed); }
  return { days, sessions: sessions.length, agents, skills, denials7d: week.denials, permissionPrompts7d: week.permissionPrompts };
}

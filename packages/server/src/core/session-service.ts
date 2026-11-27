import type { SessionSummary } from '@ai-office/shared';
import { getProject } from './project-service.js';
import { getProjectAccountEnv } from './account-service.js';
import { statusService } from './status-service.js';
import { defaultClaudeConfigDir, listTranscripts, readTranscriptHead, transcriptDir } from '../claude/transcript.js';

/** Claude config dir used when this project's terminals run (account-specific). */
export function projectConfigDir(projectId: string): string {
  const env = getProjectAccountEnv(projectId);
  return env['CLAUDE_CONFIG_DIR'] ?? process.env['CLAUDE_CONFIG_DIR'] ?? defaultClaudeConfigDir();
}

export function listProjectSessions(projectId: string, limit = 30): SessionSummary[] {
  const project = getProject(projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);
  const dir = transcriptDir(projectConfigDir(projectId), project.rootPath);
  const open = new Map<string, string>();
  for (const s of statusService.list(projectId)) {
    if (s.sessionId) open.set(s.sessionId, s.ptyId);
  }
  return listTranscripts(dir).slice(0, limit).map((t) => {
    const head = readTranscriptHead(t.file);
    return {
      sessionId: t.sessionId,
      firstPrompt: head.firstPrompt,
      startedAt: head.startedAt,
      updatedAt: t.mtime.toISOString(),
      sizeBytes: t.sizeBytes,
      openIn: open.get(t.sessionId) ?? null,
    };
  });
}

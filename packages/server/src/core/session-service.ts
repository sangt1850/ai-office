import fs from 'node:fs';
import path from 'node:path';
import type { Account, SessionSummary } from '@ai-office/shared';
import { getProject } from './project-service.js';
import { getProjectAccountEnv, getAccountEnv } from './account-service.js';
import { statusService } from './status-service.js';
import { defaultClaudeConfigDir, deriveTitle, listTranscripts, readTranscriptHead, readTranscriptTitle, transcriptDir } from '../claude/transcript.js';

/** Claude config dir used when this project's terminals run (account-specific). */
export function projectConfigDir(projectId: string): string {
  const env = getProjectAccountEnv(projectId);
  return env['CLAUDE_CONFIG_DIR'] ?? process.env['CLAUDE_CONFIG_DIR'] ?? defaultClaudeConfigDir();
}

/** Config dir a terminal runs under: the given account's, or the project's default account. */
export function resolveConfigDir(account: Account | undefined, projectId: string): string {
  if (!account) return projectConfigDir(projectId);
  return getAccountEnv(account)['CLAUDE_CONFIG_DIR'] ?? process.env['CLAUDE_CONFIG_DIR'] ?? defaultClaudeConfigDir();
}

/**
 * Make a session's transcript visible to another config dir so `claude --resume <id>` finds it.
 * Login accounts normally share `projects/` with ~/.claude through a link, in which case nothing
 * is copied. Only copies when the target lacks the file; never overwrites.
 */
export function ensureTranscriptAvailable(sessionId: string, cwd: string, fromDir: string, toDir: string): void {
  const src = path.join(transcriptDir(fromDir, cwd), `${sessionId}.jsonl`);
  const dstDir = transcriptDir(toDir, cwd);
  const dst = path.join(dstDir, `${sessionId}.jsonl`);
  if (fs.existsSync(dst)) return;
  if (!fs.existsSync(src)) throw new Error('세션 기록(transcript)을 찾을 수 없습니다.');
  fs.mkdirSync(dstDir, { recursive: true });
  fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
  const srcSub = path.join(transcriptDir(fromDir, cwd), sessionId);
  if (fs.existsSync(srcSub)) {
    try { fs.cpSync(srcSub, path.join(dstDir, sessionId), { recursive: true, force: false, errorOnExist: false }); } catch { /* subagent logs are optional */ }
  }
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
      title: readTranscriptTitle(t.file) ?? deriveTitle(head.firstPrompt),
      startedAt: head.startedAt,
      updatedAt: t.mtime.toISOString(),
      sizeBytes: t.sizeBytes,
      openIn: open.get(t.sessionId) ?? null,
    };
  });
}

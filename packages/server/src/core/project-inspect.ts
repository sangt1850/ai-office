import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export interface FolderInspection {
  path: string;
  name: string;
  exists: boolean;
  isGit: boolean;
  hasRemote: boolean;
  authorCount: number;
  recommendedMode: 'personal' | 'team';
  reason: string;
  hasClaudeMd: boolean;
  hasClaudeDir: boolean;
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf-8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  } catch {
    return null;
  }
}

/** Pure: shared repos (several authors or a remote) default to personal mode so team files are not touched. */
export function recommendMode(isGit: boolean, authorCount: number, hasRemote: boolean): { mode: 'personal' | 'team'; reason: string } {
  if (!isGit) return { mode: 'team', reason: 'git 저장소가 아니어서 커밋 영향이 없습니다' };
  if (authorCount >= 2) return { mode: 'personal', reason: `최근 커밋 작성자 ${authorCount}명 감지` };
  if (hasRemote && authorCount === 0) return { mode: 'personal', reason: '원격 저장소가 있는 공유 repo' };
  return { mode: 'team', reason: authorCount === 1 ? '최근 커밋 작성자가 1명' : '커밋 기록이 없습니다' };
}

export function inspectFolder(p: string): FolderInspection {
  const resolved = path.resolve(p);
  const exists = fs.existsSync(resolved) && fs.statSync(resolved).isDirectory();
  const base: FolderInspection = {
    path: resolved.replace(/\\/g, '/'),
    name: path.basename(resolved),
    exists,
    isGit: false,
    hasRemote: false,
    authorCount: 0,
    recommendedMode: 'personal',
    reason: '',
    hasClaudeMd: false,
    hasClaudeDir: false,
  };
  if (!exists) return { ...base, reason: '폴더가 없습니다' };

  const isGit = fs.existsSync(path.join(resolved, '.git'));
  let authorCount = 0;
  let hasRemote = false;
  if (isGit) {
    const log = git(resolved, ['log', '-n', '200', '--format=%ae']);
    if (log) authorCount = new Set(log.split(/\r?\n/).map((s) => s.trim().toLowerCase()).filter(Boolean)).size;
    hasRemote = (git(resolved, ['remote']) ?? '').trim().length > 0;
  }
  const rec = recommendMode(isGit, authorCount, hasRemote);
  return {
    ...base,
    isGit,
    hasRemote,
    authorCount,
    recommendedMode: rec.mode,
    reason: rec.reason,
    hasClaudeMd: fs.existsSync(path.join(resolved, 'CLAUDE.md')),
    hasClaudeDir: fs.existsSync(path.join(resolved, '.claude')),
  };
}

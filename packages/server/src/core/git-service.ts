import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { runOneshot } from '../claude/runner.js';

const execAsync = promisify(exec);

async function runGit(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execAsync(`git ${args.join(' ')}`, { cwd, encoding: 'utf-8' });
    return stdout.trim();
  } catch {
    return '';
  }
}

export interface Baseline {
  baseHead: string;
  baseStash: string;
  baseBranch: string;
  baseDirty: string[];
}

export async function recordBaseline(unitPath: string): Promise<Baseline> {
  const [baseHead, baseStash, baseBranch, dirtyRaw] = await Promise.all([
    runGit(unitPath, ['rev-parse', 'HEAD']),
    runGit(unitPath, ['stash', 'create']),
    runGit(unitPath, ['rev-parse', '--abbrev-ref', 'HEAD']),
    runGit(unitPath, ['status', '--short']),
  ]);

  const baseDirty = dirtyRaw
    ? dirtyRaw.split('\n').map(l => l.slice(3).trim()).filter(Boolean)
    : [];

  return { baseHead, baseStash, baseBranch, baseDirty };
}

export interface FileDiff {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  diff: string;
}

export async function getDiff(
  unitPath: string,
  baseHead: string,
  changedFiles: string[],
): Promise<FileDiff[]> {
  const results: FileDiff[] = [];

  for (const file of changedFiles) {
    const fullPath = path.join(unitPath, file);
    const existsNow = fs.existsSync(fullPath);

    // If no baseHead (no commits), all existing files are "added"
    if (!baseHead) {
      if (existsNow) {
        try {
          const content = fs.readFileSync(fullPath, 'utf-8');
          const lines = content.split('\n').map(l => `+${l}`).join('\n');
          results.push({ file, status: 'added', diff: `--- /dev/null\n+++ b/${file}\n${lines}` });
        } catch {
          results.push({ file, status: 'added', diff: '' });
        }
      }
      continue;
    }

    // Check whether file existed at baseHead
    const existedAtBase = await runGit(unitPath, ['ls-tree', '--name-only', baseHead, '--', file]);

    let status: FileDiff['status'];
    let diff: string;

    if (!existedAtBase && existsNow) {
      status = 'added';
      try {
        const content = fs.readFileSync(fullPath, 'utf-8');
        const lines = content.split('\n').map(l => `+${l}`).join('\n');
        diff = `--- /dev/null\n+++ b/${file}\n${lines}`;
      } catch {
        diff = '';
      }
    } else if (existedAtBase && !existsNow) {
      status = 'deleted';
      diff = await runGit(unitPath, ['diff', baseHead, '--', file]);
    } else {
      status = 'modified';
      diff = await runGit(unitPath, ['diff', baseHead, '--', file]);
    }

    results.push({ file, status, diff });
  }

  return results;
}

export async function commitFiles(
  unitPath: string,
  files: string[],
  message: string,
): Promise<{ hash: string }> {
  // Stage only specified files
  const fileArgs = files.map(f => `"${f}"`).join(' ');
  await execAsync(`git add -- ${fileArgs}`, { cwd: unitPath });
  await execAsync(`git commit -m "${message.replace(/"/g, '\\"')}"`, { cwd: unitPath });
  const hash = await runGit(unitPath, ['rev-parse', 'HEAD']);
  return { hash };
}

export interface RevertResult {
  reverted: string[];
  newFilesDeleted: string[];
}

export async function revertFiles(
  unitPath: string,
  baseHead: string,
  files: string[],
): Promise<RevertResult> {
  const reverted: string[] = [];
  const newFilesDeleted: string[] = [];

  for (const file of files) {
    const existedAtBase = await runGit(unitPath, ['ls-tree', '--name-only', baseHead, '--', file]);

    if (existedAtBase) {
      await execAsync(`git checkout ${baseHead} -- "${file}"`, { cwd: unitPath });
      reverted.push(file);
    } else {
      // New file — delete it
      const fullPath = path.join(unitPath, file);
      try {
        fs.unlinkSync(fullPath);
        newFilesDeleted.push(file);
      } catch { /* already gone */ }
    }
  }

  return { reverted, newFilesDeleted };
}

export async function generateCommitMessage(
  unitPath: string,
  files: string[],
  summary: string,
): Promise<string> {
  const recentLog = await runGit(unitPath, ['log', '--oneline', '-5']);
  const fileArgs = files.map(f => `"${f}"`).join(' ');
  const diffStat = files.length > 0
    ? await runGit(unitPath, ['diff', '--stat', 'HEAD', '--', ...files.map(f => `"${f}"`)])
    : '';

  const prompt = `Generate a git commit message for these changes.

Recent commits (for style reference):
${recentLog || '(no commits yet)'}

Changed files stat:
${diffStat || files.join('\n')}

Task summary:
${summary}

Rules:
- Match the style of recent commits
- First line: imperative mood, ≤72 chars
- No body unless needed
- Output ONLY the commit message, nothing else`;

  try {
    const { text } = await runOneshot({ prompt, cwd: unitPath });
    return text.trim() || `chore: update ${files.length} file(s)`;
  } catch {
    return `chore: update ${files.length} file(s)`;
  }
}

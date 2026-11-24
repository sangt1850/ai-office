import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getDb } from '../db/index.js';
import { loadConfig } from '../config.js';
import { normalizePath } from '../platform/index.js';

export interface PermissionResult {
  behavior: 'allow' | 'deny';
  message?: string;
}

// Default bash commands that are always allowed
const DEFAULT_BASH_ALLOW = [
  // git read-only
  /^git\s+(status|diff|log|show|branch|remote\s+(-v|show)|stash\s+list|ls-files|describe|rev-parse|shortlog|tag)(\s|$)/,
  // package managers (read/install only - not publish/release)
  /^(pnpm|npm|yarn)\s+(install|ci|run|exec|dlx|list|ls|info|audit|outdated|why)(\s|$)/,
  // build tools
  /^(npx\s+tsc|tsc|gradle\s+build|mvn\s+(compile|package|test)|cargo\s+(build|test|check|clippy)|go\s+(build|test|vet|fmt))(\s|$)/,
  // node runtime
  /^node\s+/,
  /^npx\s+/,
  // safe shell utilities
  /^(ls|ll|la|cat|head|tail|grep|find|rg|fd|wc|sort|uniq|cut|awk|sed|echo|printf|pwd|which|type|env|printenv)(\s|$)/,
  /^(mkdir|touch|cp|mv)(\s|$)/,
  // test runners
  /^(vitest|jest|pytest|cargo\s+test|go\s+test)(\s|$)/,
];

export function judge(tool: string, input: unknown, unitId: string): PermissionResult {
  const config = loadConfig();
  const db = getDb();

  // 1. Guard block list (global config regex)
  if (tool === 'Bash') {
    const cmd = typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>)['command'] as string ?? ''
      : String(input ?? '');

    for (const pattern of config.guard.block) {
      try {
        if (new RegExp(pattern, 'i').test(cmd)) {
          logDenied(db, tool, input, unitId, `Blocked by guard rule: ${pattern}`);
          return { behavior: 'deny', message: `Command blocked by guard rule: ${pattern}` };
        }
      } catch { /* invalid regex in config, skip */ }
    }
  }

  // 2. Edit/Write/MultiEdit: path must be inside unit
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const filePath = extractFilePath(tool, input);
    if (filePath) {
      const unitPath = getUnitPath(db, unitId);
      if (unitPath && !isInsideUnit(filePath, unitPath)) {
        const msg = `File path ${filePath} is outside unit path ${unitPath}`;
        logDenied(db, tool, input, unitId, msg);
        return { behavior: 'deny', message: msg };
      }
    }
    return { behavior: 'allow' };
  }

  // 3. Read/Grep/Glob: check deny patterns
  if (['Read', 'Grep', 'Glob'].includes(tool)) {
    const filePath = extractFilePath(tool, input);
    if (filePath) {
      for (const pattern of config.read.deny) {
        if (matchGlob(filePath, pattern)) {
          const msg = `Read denied for path matching: ${pattern}`;
          logDenied(db, tool, input, unitId, msg);
          return { behavior: 'deny', message: msg };
        }
      }
    }
    return { behavior: 'allow' };
  }

  // 4. Bash: check default allow list
  if (tool === 'Bash') {
    const cmd = typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>)['command'] as string ?? ''
      : String(input ?? '');

    for (const pattern of DEFAULT_BASH_ALLOW) {
      if (pattern.test(cmd.trim())) {
        return { behavior: 'allow' };
      }
    }

    // 5. Check saved rules in DB
    const rules = db.prepare(
      `SELECT pattern FROM permission_rule WHERE tool = ? AND (unit_id IS NULL OR unit_id = ?)`
    ).all(tool, unitId);

    for (const rule of rules) {
      try {
        if (new RegExp(rule['pattern'] as string).test(cmd)) {
          return { behavior: 'allow' };
        }
      } catch { /* invalid regex */ }
    }

    // Default deny bash
    logDenied(db, tool, input, unitId, 'No matching allow rule for bash command');
    return { behavior: 'deny', message: `Bash command not in allow list. Add a permission rule to allow it.` };
  }

  // 5. Check saved rules for other tools
  const savedRules = db.prepare(
    `SELECT pattern FROM permission_rule WHERE tool = ? AND (unit_id IS NULL OR unit_id = ?)`
  ).all(tool, unitId);

  if (savedRules.length > 0) {
    return { behavior: 'allow' };
  }

  // 6. Unknown tool — allow by default (Claude's built-in tools are generally safe)
  return { behavior: 'allow' };
}

export function saveRule(unitId: string | null, tool: string, pattern: string): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO permission_rule (id, unit_id, tool, pattern) VALUES (?, ?, ?, ?)`
  ).run(randomUUID(), unitId, tool, pattern);
}

function logDenied(db: ReturnType<typeof getDb>, tool: string, input: unknown, unitId: string, reason: string): void {
  try {
    db.prepare(
      `INSERT INTO permission_req (id, task_id, tool, input, decision) VALUES (?, ?, ?, ?, ?)`
    ).run(randomUUID(), unitId, tool, JSON.stringify(input), `deny: ${reason}`);
  } catch { /* non-critical */ }
}

function getUnitPath(db: ReturnType<typeof getDb>, unitId: string): string | null {
  try {
    const row = db.prepare(`SELECT path FROM unit WHERE id = ?`).get(unitId);
    return row ? (row['path'] as string) : null;
  } catch { return null; }
}

function isInsideUnit(filePath: string, unitPath: string): boolean {
  const normalFile = normalizePath(filePath);
  const normalUnit = normalizePath(unitPath);
  return normalFile.startsWith(normalUnit + '/') || normalFile === normalUnit;
}

function extractFilePath(tool: string, input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const obj = input as Record<string, unknown>;

  switch (tool) {
    case 'Read':
    case 'Write':
      return (obj['file_path'] as string | undefined) ?? null;
    case 'Edit':
    case 'MultiEdit':
      return (obj['file_path'] as string | undefined) ?? null;
    case 'Grep':
      return (obj['path'] as string | undefined) ?? null;
    case 'Glob':
      return (obj['path'] as string | undefined) ?? null;
    case 'NotebookEdit':
      return (obj['notebook_path'] as string | undefined) ?? null;
    default:
      return null;
  }
}

function matchGlob(filePath: string, pattern: string): boolean {
  // Convert glob to regex: ** → .*, * → [^/]*
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DOUBLE_STAR__/g, '.*');
  try {
    return new RegExp(escaped).test(filePath.replace(/\\/g, '/'));
  } catch { return false; }
}

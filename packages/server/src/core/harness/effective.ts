/**
 * Effective (merged) settings and permission checks.
 * Rules from docs (code.claude.com/docs/en/settings, /permissions):
 *  - precedence: local > project > user for scalar keys
 *  - permission lists are merged across files
 *  - evaluation: deny, then ask, then allow; first match decides
 *  - Bash: `*` is a wildcard ("npm run test *" needs a space boundary), trailing `:*` = prefix
 *  - Read/Edit: gitignore-style paths (`//abs`, `~/home`, `/relative-to-settings-source`, `./rel` or `rel`)
 */
import os from 'node:os';
import path from 'node:path';

export type PermKind = 'allow' | 'ask' | 'deny';

export interface SettingsSource {
  key: string;
  label: string;
  /** directory that `/path` rules are relative to */
  baseDir: string;
  data: Record<string, unknown>;
}

export interface EffectiveRule {
  kind: PermKind;
  rule: string;
  sourceKey: string;
  sourceLabel: string;
}

export interface EffectiveValue {
  key: string;
  value: unknown;
  sourceKey: string;
  sourceLabel: string;
  overridden: Array<{ value: unknown; sourceKey: string; sourceLabel: string }>;
}

export interface Effective {
  rules: EffectiveRule[];
  values: EffectiveValue[];
  defaultMode: string | null;
}

/** sources ordered from lowest to highest precedence (user, project, local) */
export function mergeSettings(sources: SettingsSource[]): Effective {
  const rules: EffectiveRule[] = [];
  const byKey = new Map<string, EffectiveValue>();
  let defaultMode: string | null = null;
  for (const src of sources) {
    const perms = src.data['permissions'];
    if (perms && typeof perms === 'object' && !Array.isArray(perms)) {
      for (const kind of ['deny', 'ask', 'allow'] as const) {
        const list = (perms as Record<string, unknown>)[kind];
        if (Array.isArray(list)) {
          for (const r of list) if (typeof r === 'string') rules.push({ kind, rule: r, sourceKey: src.key, sourceLabel: src.label });
        }
      }
      const dm = (perms as Record<string, unknown>)['defaultMode'];
      if (typeof dm === 'string') defaultMode = dm;
    }
    for (const [k, v] of Object.entries(src.data)) {
      if (k === 'permissions' || k === 'hooks') continue;
      const prev = byKey.get(k);
      const entry: EffectiveValue = { key: k, value: v, sourceKey: src.key, sourceLabel: src.label, overridden: [] };
      if (prev) entry.overridden = [...prev.overridden, { value: prev.value, sourceKey: prev.sourceKey, sourceLabel: prev.sourceLabel }];
      byKey.set(k, entry);
    }
  }
  const order: Record<PermKind, number> = { deny: 0, ask: 1, allow: 2 };
  rules.sort((a, b) => order[a.kind] - order[b.kind]);
  return { rules, values: [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key)), defaultMode };
}

export interface ParsedRule {
  tool: string;
  spec: string | null;
}

export function parseRule(rule: string): ParsedRule | null {
  const m = /^\s*([A-Za-z_][\w.-]*(?:__[\w.-]+)*)\s*(?:\((.*)\))?\s*$/.exec(rule);
  if (!m) return null;
  return { tool: m[1]!, spec: m[2] === undefined ? null : m[2] };
}

function escapeRe(s: string): string {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

/** Bash rule spec vs a command line. */
export function matchBash(spec: string, command: string): boolean {
  const cmd = command.trim();
  let s = spec.trim();
  if (s.endsWith(':*')) {
    const prefix = s.slice(0, -2).trim();
    return cmd === prefix || cmd.startsWith(prefix + ' ') || (prefix.endsWith(' ') && cmd.startsWith(prefix));
  }
  if (!s.includes('*')) return cmd === s;
  // " *" at the end: word boundary (matches "x" and "x ..."), plain "*": anything
  let re = '';
  while (s.length) {
    if (s.endsWith(' *') && s.indexOf('*') === s.length - 1) {
      re += `${escapeRe(s.slice(0, -2))}(?: .*)?`;
      s = '';
      break;
    }
    const i = s.indexOf('*');
    if (i < 0) { re += escapeRe(s); break; }
    re += escapeRe(s.slice(0, i)) + '.*';
    s = s.slice(i + 1);
  }
  return new RegExp(`^${re}$`, 's').test(cmd);
}

/** gitignore-like glob → RegExp over forward-slash paths. */
function globToRe(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += escapeRe(c);
  }
  return new RegExp(`^${re}$`, process.platform === 'win32' ? 'i' : '');
}

function norm(p: string): string {
  return p.replace(/\\/g, '/');
}

/** Path rule spec (Read/Edit/Write) vs a target path. */
export function matchPath(spec: string, target: string, ctx: { cwd: string; baseDir: string }): boolean {
  const s = spec.trim();
  const absTarget = norm(path.resolve(ctx.cwd, target));
  let pattern: string;
  if (s.startsWith('//')) {
    // absolute: //etc/x, //C:/x or //c/x on Windows
    let abs = norm(s.slice(1));
    if (/^\/[A-Za-z]:\//.test(abs)) abs = abs.slice(1);
    else if (process.platform === 'win32' && /^\/[A-Za-z]\//.test(abs)) abs = `${abs[1]}:${abs.slice(2)}`;
    pattern = abs;
  }
  else if (s.startsWith('~/')) pattern = norm(path.join(os.homedir(), s.slice(2)));
  else if (s.startsWith('/')) pattern = norm(path.join(ctx.baseDir, s.slice(1)));
  else {
    const rel = s.startsWith('./') ? s.slice(2) : s;
    // gitignore: a pattern without a slash matches at any depth
    if (!rel.includes('/')) {
      // matches the file itself or any directory above it ("node_modules" covers everything inside)
      const re = globToRe(rel);
      return absTarget.split('/').some((seg) => re.test(seg));
    }
    pattern = norm(path.join(ctx.cwd, rel));
  }
  // drive letters: compare case-insensitively on windows (handled by flag)
  const re = globToRe(pattern);
  if (re.test(absTarget)) return true;
  // a directory pattern also covers files below it
  return globToRe(pattern.replace(/\/$/, '') + '/**').test(absTarget);
}

const PATH_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep']);
const EDIT_FAMILY = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

export interface CheckResult {
  decision: PermKind | 'default';
  rule: EffectiveRule | null;
  parsed: ParsedRule | null;
}

/** Decide what Claude Code would do for a tool call such as "Bash(git push origin main)" or "Read(.env)". */
export function checkPermission(effective: Effective, request: string, ctx: { cwd: string; baseDirs: Record<string, string> }): CheckResult {
  const req = parseRule(request);
  if (!req) return { decision: 'default', rule: null, parsed: null };
  for (const kind of ['deny', 'ask', 'allow'] as const) {
    for (const r of effective.rules) {
      if (r.kind !== kind) continue;
      const pr = parseRule(r.rule);
      if (!pr) continue;
      const sameTool = pr.tool === req.tool || (pr.tool === 'Edit' && EDIT_FAMILY.has(req.tool));
      if (!sameTool) continue;
      if (pr.spec === null || pr.spec === '' || pr.spec === '*') return { decision: kind, rule: r, parsed: req };
      if (req.spec === null) continue;
      let hit = false;
      if (req.tool === 'Bash') hit = matchBash(pr.spec, req.spec);
      else if (PATH_TOOLS.has(req.tool)) hit = matchPath(pr.spec, req.spec, { cwd: ctx.cwd, baseDir: ctx.baseDirs[r.sourceKey] ?? ctx.cwd });
      else hit = pr.spec === req.spec || (pr.spec.endsWith('*') && req.spec.startsWith(pr.spec.slice(0, -1)));
      if (hit) return { decision: kind, rule: r, parsed: req };
    }
  }
  return { decision: 'default', rule: null, parsed: req };
}

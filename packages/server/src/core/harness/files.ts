/**
 * Harness file registry: which Claude Code files make up a project's harness,
 * how they are addressed (file keys) and which scope they belong to.
 *
 * File keys:
 *   project:<relative path>   e.g. project:CLAUDE.md, project:.claude/skills/deploy/SKILL.md
 *   global:<relative path>    relative to the account's Claude config dir, e.g. global:skills/x/SKILL.md
 *
 * Custom subagents (.claude/agents) are intentionally not managed by the app.
 *
 * Commands (.claude/commands/<name>.md, one optional sub-folder for namespacing) are the older
 * form of skills; Claude Code still loads them as /<name>, so they are part of the harness too.
 *
 * Skill files (kind 'skill-file') are the other text files inside a skill folder, e.g.
 * skills/<name>/references/api.md. They are not listed on their own; skill transfer writes them.
 *
 * Sub-folder memory (project:<dir>/CLAUDE.md, e.g. project:web-api/CLAUDE.md) is read by Claude Code
 * when it works on files in that folder. Monorepos often have no root CLAUDE.md but one per app.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileTextSync } from '../../platform/process.js';

export type HarnessKind = 'memory' | 'skill' | 'skill-file' | 'command' | 'settings' | 'mcp';
export type HarnessScope = 'global' | 'team' | 'personal';
export type Layer = 'project' | 'global';

export interface HarnessFile {
  key: string;
  layer: Layer;
  kind: HarnessKind;
  /** relative path inside the layer root */
  rel: string;
  abs: string;
  scope: HarnessScope;
  exists: boolean;
  /** skill / command name */
  name: string | null;
  lines: number;
  bytes: number;
  hash: string;
  mtime: string | null;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** One path segment inside a skill folder (no leading dot, no separators). */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._ -]{0,99}$/;
/** Deepest skill sub-file: <name>/a/b/c/d/file */
const MAX_SKILL_DEPTH = 6;

/** Folder names never scanned for sub-folder CLAUDE.md (dependencies, build output, VCS). */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'target', 'out', 'vendor', 'coverage', 'bin', 'obj', '__pycache__', 'venv', 'env']);
/** Sub-folder CLAUDE.md is looked up at most this deep: a/b/c/CLAUDE.md */
export const MAX_SUB_MEMORY_DEPTH = 3;

function subMemoryDir(parts: string[]): boolean {
  return parts.length >= 1 && parts.length <= MAX_SUB_MEMORY_DEPTH
    && parts.every((x) => SEGMENT.test(x) && !x.endsWith('.') && !x.endsWith(' ') && !SKIP_DIRS.has(x.toLowerCase()));
}

const PROJECT_FIXED: Array<{ rel: string; kind: HarnessKind }> = [
  { rel: 'CLAUDE.md', kind: 'memory' },
  { rel: 'CLAUDE.local.md', kind: 'memory' },
  { rel: '.claude/CLAUDE.md', kind: 'memory' },
  { rel: '.claude/settings.json', kind: 'settings' },
  { rel: '.claude/settings.local.json', kind: 'settings' },
  { rel: '.mcp.json', kind: 'mcp' },
];

const GLOBAL_FIXED: Array<{ rel: string; kind: HarnessKind }> = [
  { rel: 'CLAUDE.md', kind: 'memory' },
  { rel: 'settings.json', kind: 'settings' },
];

export function hashText(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf-8').digest('hex').slice(0, 32);
}

export function readText(abs: string): string | null {
  try {
    return fs.readFileSync(abs, 'utf-8');
  } catch {
    return null;
  }
}

/** Validate a file key and map it to layer/kind/rel. Returns null for anything outside the harness. */
export function classifyKey(key: string): { layer: Layer; rel: string; kind: HarnessKind; name: string | null } | null {
  const i = key.indexOf(':');
  if (i < 0) return null;
  const layer = key.slice(0, i);
  const rel = key.slice(i + 1).replace(/\\/g, '/');
  if (layer !== 'project' && layer !== 'global') return null;
  if (rel.includes('..') || rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return null;

  const fixed = (layer === 'project' ? PROJECT_FIXED : GLOBAL_FIXED).find((f) => f.rel === rel);
  if (fixed) return { layer, rel, kind: fixed.kind, name: null };

  const skillsPrefix = layer === 'project' ? '.claude/skills/' : 'skills/';
  const commandsPrefix = layer === 'project' ? '.claude/commands/' : 'commands/';
  if (rel.startsWith(skillsPrefix)) {
    const parts = rel.slice(skillsPrefix.length).split('/');
    if (parts.length === 2 && parts[1] === 'SKILL.md' && NAME.test(parts[0]!)) {
      return { layer, rel, kind: 'skill', name: parts[0]! };
    }
    if (parts.length >= 2 && parts.length <= MAX_SKILL_DEPTH && NAME.test(parts[0]!) && parts.slice(1).every((x) => SEGMENT.test(x) && !x.endsWith('.') && !x.endsWith(' '))) {
      return { layer, rel, kind: 'skill-file', name: parts[0]! };
    }
  }
  if (rel.startsWith(commandsPrefix)) {
    const parts = rel.slice(commandsPrefix.length).split('/');
    const file = parts[parts.length - 1]!;
    if (parts.length > 2 || !file.endsWith('.md')) return null;
    const name = file.slice(0, -3);
    if (!NAME.test(name) || (parts.length === 2 && !NAME.test(parts[0]!))) return null;
    return { layer, rel, kind: 'command', name };
  }
  if (layer === 'project' && rel.endsWith('/CLAUDE.md')) {
    const dirs = rel.split('/').slice(0, -1);
    if (subMemoryDir(dirs)) return { layer, rel, kind: 'memory', name: null };
  }
  return null;
}

export function skillKey(layer: Layer, name: string): string {
  return layer === 'project' ? `project:.claude/skills/${name}/SKILL.md` : `global:skills/${name}/SKILL.md`;
}

/** Root folder of a layer's skills / commands, relative to the layer root. */
export function skillsDirRel(layer: Layer): string {
  return layer === 'project' ? '.claude/skills' : 'skills';
}
export function commandsDirRel(layer: Layer): string {
  return layer === 'project' ? '.claude/commands' : 'commands';
}

export function isValidName(name: string): boolean {
  return NAME.test(name);
}

function gitIgnored(root: string, rels: string[]): Set<string> {
  const out = new Set<string>();
  if (rels.length === 0 || !fs.existsSync(path.join(root, '.git'))) return out;
  // exit code 1 = nothing ignored (empty stdout)
  const r = execFileTextSync('git', ['check-ignore', '--stdin'], { cwd: root, input: rels.join('\n') });
  for (const line of r.stdout.split(/\r?\n/)) if (line.trim()) out.add(line.trim().replace(/\\/g, '/'));
  return out;
}

function describe(layer: Layer, root: string, rel: string, kind: HarnessKind, name: string | null, scope: HarnessScope): HarnessFile {
  const abs = path.join(root, ...rel.split('/'));
  const text = readText(abs);
  let mtime: string | null = null;
  try { mtime = fs.statSync(abs).mtime.toISOString(); } catch { /* missing */ }
  return {
    key: `${layer}:${rel}`,
    layer,
    kind,
    rel,
    abs,
    scope,
    exists: text !== null,
    name,
    lines: text === null ? 0 : text.split(/\r?\n/).length - (text.endsWith('\n') ? 1 : 0),
    bytes: text === null ? 0 : Buffer.byteLength(text, 'utf-8'),
    hash: hashText(text ?? ''),
    mtime,
  };
}

function listDir(dir: string): string[] {
  try { return fs.readdirSync(dir); } catch { return []; }
}

/** <dir>/<name>.md and <dir>/<sub>/<name>.md, as paths relative to dir. */
function listCommands(dir: string): Array<{ rel: string; name: string }> {
  const out: Array<{ rel: string; name: string }> = [];
  for (const f of listDir(dir)) {
    if (f.endsWith('.md')) {
      if (NAME.test(f.slice(0, -3))) out.push({ rel: f, name: f.slice(0, -3) });
    } else if (NAME.test(f) && fs.statSync(path.join(dir, f), { throwIfNoEntry: false })?.isDirectory()) {
      for (const g of listDir(path.join(dir, f))) {
        if (g.endsWith('.md') && NAME.test(g.slice(0, -3))) out.push({ rel: `${f}/${g}`, name: g.slice(0, -3) });
      }
    }
  }
  return out;
}

/** Existing <dir>/CLAUDE.md files below the project root (not the root itself), sorted. */
export function findSubMemory(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, parts: string[]) => {
    if (parts.length >= MAX_SUB_MEMORY_DEPTH) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const next = [...parts, e.name];
      if (!subMemoryDir(next)) continue;
      const abs = path.join(dir, e.name);
      if (fs.existsSync(path.join(abs, 'CLAUDE.md'))) out.push(`${next.join('/')}/CLAUDE.md`);
      walk(abs, next);
    }
  };
  walk(root, []);
  return out.sort();
}

/** All harness files of a project root (existing ones plus the fixed files that could be created). */
export function listProjectFiles(root: string): HarnessFile[] {
  const rels: Array<{ rel: string; kind: HarnessKind; name: string | null }> = PROJECT_FIXED.map((f) => ({ ...f, name: null }));
  for (const rel of findSubMemory(root)) rels.push({ rel, kind: 'memory', name: null });
  for (const d of listDir(path.join(root, '.claude', 'skills'))) {
    if (NAME.test(d) && fs.existsSync(path.join(root, '.claude', 'skills', d, 'SKILL.md'))) {
      rels.push({ rel: `.claude/skills/${d}/SKILL.md`, kind: 'skill', name: d });
    }
  }
  for (const c of listCommands(path.join(root, '.claude', 'commands'))) rels.push({ rel: `.claude/commands/${c.rel}`, kind: 'command', name: c.name });
  const ignored = gitIgnored(root, rels.map((r) => r.rel));
  return rels.map((r) => {
    const personal = r.rel === 'CLAUDE.local.md' || r.rel === '.claude/settings.local.json' || ignored.has(r.rel);
    return describe('project', root, r.rel, r.kind, r.name, personal ? 'personal' : 'team');
  });
}

export function listGlobalFiles(configDir: string): HarnessFile[] {
  const rels: Array<{ rel: string; kind: HarnessKind; name: string | null }> = GLOBAL_FIXED.map((f) => ({ ...f, name: null }));
  for (const d of listDir(path.join(configDir, 'skills'))) {
    if (NAME.test(d) && fs.existsSync(path.join(configDir, 'skills', d, 'SKILL.md'))) {
      rels.push({ rel: `skills/${d}/SKILL.md`, kind: 'skill', name: d });
    }
  }
  for (const c of listCommands(path.join(configDir, 'commands'))) rels.push({ rel: `commands/${c.rel}`, kind: 'command', name: c.name });
  return rels.map((r) => describe('global', configDir, r.rel, r.kind, r.name, 'global'));
}

/** Resolve a file key to an absolute path, or null if the key is not a harness file. */
export function resolveKey(key: string, roots: { projectRoot?: string; configDir: string }): { abs: string; layer: Layer; rel: string; kind: HarnessKind; name: string | null } | null {
  const c = classifyKey(key);
  if (!c) return null;
  const root = c.layer === 'project' ? roots.projectRoot : roots.configDir;
  if (!root) return null;
  return { ...c, abs: path.join(root, ...c.rel.split('/')) };
}

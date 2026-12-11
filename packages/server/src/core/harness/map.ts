/**
 * Harness map: everything Claude Code reads when it runs in a project, in load order, with the
 * cost of keeping it in context and the evidence that it is used. Read-only.
 *
 * Loading model (code.claude.com/docs/en/memory, /skills, /settings):
 *  - CLAUDE.md files from the user config dir and the project root are loaded at session start,
 *    together with the files they @import.
 *  - <sub-folder>/CLAUDE.md is loaded when Claude works on files in that folder.
 *  - Skills and commands: only name + description are listed up front; the body is read when called.
 *  - Hooks, permissions, MCP servers and plugins come from the settings files (user, project, local)
 *    and ~/.claude.json; they cost no context but shape what Claude may do.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import { homeDir } from '../../platform/paths.js';
import { defaultClaudeConfigDir } from '../../claude/transcript.js';
import { harnessUsage } from '../runs-service.js';
import { STATUS_MARKER } from '../hook-installer.js';
import { CATALOG } from '../hook-library.js';
import { listGlobalFiles, listProjectFiles, readText, type HarnessFile } from './files.js';
import { parseFrontmatter } from './frontmatter.js';
import { estimateTokens } from './validate.js';
import { effectiveSettings, type Ctx } from './service.js';

export type MapGroup = 'memory' | 'skill' | 'hook' | 'permission' | 'mcp' | 'plugin';
export type MapSource = 'global' | 'team' | 'personal' | 'plugin' | 'app';
/** always: in context from the start; folder: when Claude touches that folder; call: body read when used; none: no context cost */
export type MapLoad = 'always' | 'folder' | 'call' | 'none';

export interface MapItem {
  id: string;
  group: MapGroup;
  label: string;
  /** path, command or other detail */
  detail: string | null;
  /** harness file key when the app can open it */
  key: string | null;
  source: MapSource;
  load: MapLoad;
  /** tokens added to every session (always) or when the folder is touched (folder) */
  tokens: number;
  exists: boolean;
  usage: { count: number; last: string | null } | null;
  /** changed after the app's last write (by Claude in a terminal, an editor, git…) */
  changedOutsideApp: boolean;
  mtime: string | null;
  note: string | null;
  /** for imports: the memory file that imports it */
  parent: string | null;
}

export interface HarnessMap {
  configDir: string;
  items: MapItem[];
  totals: { alwaysTokens: number; folderTokens: number; usageDays: number; sessions: number };
  permissions: { allow: number; ask: number; deny: number; defaultMode: string | null; denials7d: number | null };
  errors: Array<{ key: string; message: string }>;
}

const USAGE_DAYS = 30;
const ROOT_MEMORY = new Set(['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md']);

/** `@path` references outside code blocks (Claude Code imports, max depth 5 — we follow one level). */
export function findImports(text: string): string[] {
  const out: string[] = [];
  let fence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const plain = line.replace(/`[^`]*`/g, '');
    for (const m of plain.matchAll(/(?:^|\s)@((?:~|\.{1,2})?[\\/]?[^\s@`'"()<>]+)/g)) {
      const ref = m[1]!.replace(/[.,;:!?)]+$/, '');
      // a path, not a mention: has a separator or a file extension
      if (/[\\/]/.test(ref) || /\.[A-Za-z0-9]{1,8}$/.test(ref)) out.push(ref);
    }
  }
  return [...new Set(out)];
}

export function resolveImport(ref: string, fromFile: string): string {
  if (ref.startsWith('~/') || ref.startsWith('~\\')) return path.join(homeDir(), ref.slice(2));
  if (path.isAbsolute(ref)) return ref;
  return path.resolve(path.dirname(fromFile), ref);
}

/** Last app write per file key → its after-hash, to tell changes made outside the app. */
function lastWrites(ctx: Ctx): Map<string, string> {
  const rows = getDb().prepare(
    `SELECT file_key, after_hash FROM harness_change WHERE id IN (SELECT MAX(id) FROM harness_change WHERE project_id = ? OR (project_id IS NULL AND config_dir = ?) GROUP BY file_key)`,
  ).all(ctx.projectId, ctx.configDir);
  return new Map(rows.map((r) => [r['file_key'] as string, r['after_hash'] as string]));
}

function descriptionTokens(text: string): number {
  const fm = parseFrontmatter(text);
  const d = fm.data['description'];
  const name = fm.data['name'];
  const desc = typeof d === 'string' ? d : fm.body.trim().split(/\r?\n/)[0] ?? '';
  return estimateTokens(`${typeof name === 'string' ? name : ''} ${desc}`);
}

const ClaudeJson = z.object({
  mcpServers: z.record(z.string(), z.unknown()).optional(),
  projects: z.record(z.string(), z.object({ mcpServers: z.record(z.string(), z.unknown()).optional() }).passthrough()).optional(),
}).passthrough();

/** ~/.claude.json for the default config dir, <configDir>/.claude.json for an account's own dir. */
function claudeJsonPath(configDir: string): string {
  const def = defaultClaudeConfigDir();
  return path.resolve(configDir) === path.resolve(def) ? path.join(homeDir(), '.claude.json') : path.join(configDir, '.claude.json');
}

function readJson(abs: string): unknown {
  const t = readText(abs);
  if (!t?.trim()) return null;
  try { return JSON.parse(t) as unknown; } catch { return null; }
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export async function harnessMap(ctx: Ctx): Promise<HarnessMap> {
  const items: MapItem[] = [];
  const written = lastWrites(ctx);
  let usage: Awaited<ReturnType<typeof harnessUsage>> | null = null;
  if (ctx.projectId) { try { usage = await harnessUsage(ctx.projectId, USAGE_DAYS); } catch { usage = null; } }

  const outside = (f: HarnessFile) => f.exists && written.has(f.key) && written.get(f.key) !== f.hash;
  const globalFiles = listGlobalFiles(ctx.configDir);
  const projectFiles = ctx.projectRoot ? listProjectFiles(ctx.projectRoot) : [];

  // --- memory, in load order: user → project root → local → sub-folders, imports after their parent
  const isSub = (f: HarnessFile) => f.layer === 'project' && !ROOT_MEMORY.has(f.rel);
  const memory = [
    ...globalFiles.filter((f) => f.kind === 'memory'),
    ...projectFiles.filter((f) => f.kind === 'memory' && !isSub(f)),
    ...projectFiles.filter((f) => f.kind === 'memory' && isSub(f)),
  ];
  for (const f of memory) {
    const sub = isSub(f);
    // optional files that do not exist are noise, except the main project CLAUDE.md
    if (!f.exists && f.key !== 'project:CLAUDE.md' && f.key !== 'global:CLAUDE.md') continue;
    const text = f.exists ? readText(f.abs) ?? '' : '';
    const load: MapLoad = sub ? 'folder' : 'always';
    items.push({
      id: f.key, group: 'memory', label: f.layer === 'global' ? '전역 CLAUDE.md' : f.rel, detail: f.abs, key: f.key,
      source: f.scope, load, tokens: f.exists ? estimateTokens(text) : 0, exists: f.exists, usage: null,
      changedOutsideApp: outside(f), mtime: f.mtime, parent: null,
      note: !f.exists ? (f.layer === 'global' ? '전역 지시문이 없습니다' : '프로젝트 루트에 CLAUDE.md가 없습니다') : sub ? `${f.rel.slice(0, -'/CLAUDE.md'.length)}/ 안의 파일을 다룰 때 읽힘` : null,
    });
    for (const ref of findImports(text)) {
      const abs = resolveImport(ref, f.abs);
      const t = readText(abs);
      items.push({
        id: `${f.key}#${ref}`, group: 'memory', label: `@${ref}`, detail: abs, key: null, source: f.scope, load,
        tokens: t === null ? 0 : estimateTokens(t), exists: t !== null, usage: null, changedOutsideApp: false,
        mtime: t === null ? null : fs.statSync(abs).mtime.toISOString(), parent: f.key,
        note: t === null ? '가져올 파일이 없습니다' : `${f.layer === 'global' ? '전역 CLAUDE.md' : f.rel}에서 가져옴`,
      });
    }
  }

  // --- skills and commands (project first: the project wins on a name clash)
  const seen = new Set<string>();
  for (const f of [...projectFiles, ...globalFiles].filter((x) => x.kind === 'skill' || x.kind === 'command')) {
    const text = readText(f.abs) ?? '';
    const name = f.name ?? f.rel;
    const shadowed = seen.has(`${f.kind}:${name}`);
    seen.add(`${f.kind}:${name}`);
    const u = usage?.skills[name] ?? null;
    items.push({
      id: f.key, group: 'skill', label: `/${name}`, detail: f.abs, key: f.key, source: f.scope, load: 'call',
      tokens: descriptionTokens(text), exists: true, usage: usage ? (u ?? { count: 0, last: null }) : null,
      changedOutsideApp: outside(f), mtime: f.mtime, parent: null,
      note: [f.kind === 'command' ? '명령' : '스킬', shadowed ? '같은 이름의 프로젝트 항목에 가려짐' : null].filter(Boolean).join(' · '),
    });
  }

  // --- settings: hooks, plugins, permissions
  const eff = effectiveSettings(ctx);
  const settingsFiles: Array<{ key: string; abs: string; source: MapSource }> = [{ key: 'global:settings.json', abs: path.join(ctx.configDir, 'settings.json'), source: 'global' }];
  if (ctx.projectRoot) {
    settingsFiles.push(
      { key: 'project:.claude/settings.json', abs: path.join(ctx.projectRoot, '.claude', 'settings.json'), source: 'team' },
      { key: 'project:.claude/settings.local.json', abs: path.join(ctx.projectRoot, '.claude', 'settings.local.json'), source: 'personal' },
    );
  }
  const db = getDb();
  const fired = (detail: string) => ctx.projectId
    ? db.prepare(`SELECT COUNT(*) AS n, MAX(at) AS last FROM hook_event WHERE project_id = ? AND event = 'LibraryHook' AND detail = ? AND at >= datetime('now', ?)`).get(ctx.projectId, detail, `-${USAGE_DAYS} days`)
    : null;
  const statusFired = ctx.projectId
    ? db.prepare(`SELECT COUNT(*) AS n, MAX(at) AS last FROM hook_event WHERE project_id = ? AND event != 'LibraryHook' AND at >= datetime('now', ?)`).get(ctx.projectId, `-${USAGE_DAYS} days`)
    : null;
  for (const sf of settingsFiles) {
    const data = readJson(sf.abs);
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    const hooks = (data as Record<string, unknown>)['hooks'];
    if (hooks && typeof hooks === 'object' && !Array.isArray(hooks)) {
      for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
        if (!Array.isArray(groups)) continue;
        groups.forEach((g: unknown, gi) => {
          const gg = (g ?? {}) as { matcher?: unknown; hooks?: unknown };
          const list = Array.isArray(gg.hooks) ? gg.hooks as Array<Record<string, unknown>> : [];
          list.forEach((h, hi) => {
            const command = typeof h['command'] === 'string' ? h['command'] as string : String(h['type'] ?? '?');
            const lib = CATALOG.find((c) => command.includes(`aioffice:${c.id}`));
            const status = command.includes(STATUS_MARKER);
            const row = lib ? fired(lib.id) : status ? statusFired : null;
            const matcher = typeof gg.matcher === 'string' && gg.matcher ? ` (${gg.matcher})` : '';
            items.push({
              id: `${sf.key}#hooks.${event}.${gi}.${hi}`, group: 'hook',
              label: lib ? `${lib.name} — ${event}${matcher}` : status ? `AI Office 상태 보고 — ${event}` : `${event}${matcher}`,
              detail: command, key: sf.key, source: lib || status ? 'app' : sf.source, load: 'none', tokens: 0, exists: true,
              usage: row ? { count: Number(row['n']), last: (row['last'] as string | null) ?? null } : null,
              changedOutsideApp: false, mtime: null, parent: null,
              note: lib || status ? `AI Office 훅 · ${sf.key.replace(/^[a-z]+:/, '')}` : sf.key.replace(/^[a-z]+:/, ''),
            });
          });
        });
      }
    }
    const plugins = (data as Record<string, unknown>)['enabledPlugins'];
    if (plugins && typeof plugins === 'object' && !Array.isArray(plugins)) {
      for (const [name, on] of Object.entries(plugins as Record<string, unknown>)) {
        if (on !== true) continue;
        items.push({
          id: `${sf.key}#plugin.${name}`, group: 'plugin', label: name.split('@')[0] ?? name, detail: name, key: sf.key, source: 'plugin',
          load: 'call', tokens: 0, exists: true, usage: null, changedOutsideApp: false, mtime: null, parent: null,
          note: `플러그인 · ${sf.key.replace(/^[a-z]+:/, '')}에서 켬 (스킬·명령·훅·MCP를 더할 수 있음)`,
        });
      }
    }
    const mcp = (data as Record<string, unknown>)['mcpServers'];
    if (mcp && typeof mcp === 'object' && !Array.isArray(mcp)) {
      for (const name of Object.keys(mcp)) {
        items.push({ id: `${sf.key}#mcp.${name}`, group: 'mcp', label: name, detail: null, key: sf.key, source: sf.source, load: 'none', tokens: 0, exists: true, usage: null, changedOutsideApp: false, mtime: null, parent: null, note: sf.key.replace(/^[a-z]+:/, '') });
      }
    }
  }

  // --- MCP servers: .mcp.json (team) and ~/.claude.json (user, and local per project)
  if (ctx.projectRoot) {
    const mj = readJson(path.join(ctx.projectRoot, '.mcp.json'));
    const servers = mj && typeof mj === 'object' ? (mj as Record<string, unknown>)['mcpServers'] : null;
    if (servers && typeof servers === 'object') {
      for (const name of Object.keys(servers)) items.push({ id: `project:.mcp.json#${name}`, group: 'mcp', label: name, detail: null, key: 'project:.mcp.json', source: 'team', load: 'none', tokens: 0, exists: true, usage: null, changedOutsideApp: false, mtime: null, parent: null, note: '.mcp.json' });
    }
  }
  const cj = ClaudeJson.safeParse(readJson(claudeJsonPath(ctx.configDir)));
  if (cj.success) {
    for (const name of Object.keys(cj.data.mcpServers ?? {})) items.push({ id: `claude.json#user.${name}`, group: 'mcp', label: name, detail: null, key: null, source: 'global', load: 'none', tokens: 0, exists: true, usage: null, changedOutsideApp: false, mtime: null, parent: null, note: '.claude.json (사용자 전체)' });
    if (ctx.projectRoot) {
      const root = norm(ctx.projectRoot);
      for (const [p, v] of Object.entries(cj.data.projects ?? {})) {
        if (norm(p) !== root) continue;
        for (const name of Object.keys(v.mcpServers ?? {})) items.push({ id: `claude.json#local.${name}`, group: 'mcp', label: name, detail: null, key: null, source: 'personal', load: 'none', tokens: 0, exists: true, usage: null, changedOutsideApp: false, mtime: null, parent: null, note: '.claude.json (이 프로젝트만)' });
      }
    }
  }

  const count = (k: 'allow' | 'ask' | 'deny') => eff.rules.filter((r) => r.kind === k).length;
  return {
    configDir: ctx.configDir,
    items,
    totals: {
      alwaysTokens: items.filter((i) => i.load === 'always' || (i.group === 'skill')).reduce((n, i) => n + i.tokens, 0),
      folderTokens: items.filter((i) => i.load === 'folder').reduce((n, i) => n + i.tokens, 0),
      usageDays: USAGE_DAYS,
      sessions: usage?.sessions ?? 0,
    },
    permissions: { allow: count('allow'), ask: count('ask'), deny: count('deny'), defaultMode: eff.defaultMode, denials7d: usage?.denials7d ?? null },
    errors: eff.errors,
  };
}

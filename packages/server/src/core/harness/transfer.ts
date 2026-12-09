/**
 * Skill transfer: export chosen skills/commands of one layer as a JSON bundle file and preview
 * importing a bundle into another layer (possibly on another PC).
 *
 * Nothing here writes. Import goes through the normal diff → approve → writeFile path on the client,
 * one file at a time, so backups and change history work as for any other harness edit.
 * Bundles hold text files only and relative paths only (no machine paths).
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  classifyKey, hashText, readText, listProjectFiles, isValidName, skillsDirRel, commandsDirRel,
  type HarnessScope, type Layer,
} from './files.js';
import { HarnessError, type Ctx } from './service.js';
import { getProject } from '../project-service.js';

export const BUNDLE_FORMAT = 'ai-office-skills';
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES_PER_SKILL = 200;
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv']);

const BundleFile = z.object({ path: z.string().min(1).max(400), text: z.string().max(MAX_FILE_BYTES) });
const BundleItem = z.object({
  kind: z.enum(['skill', 'command']),
  name: z.string().min(1).max(64),
  files: z.array(BundleFile).min(1).max(MAX_FILES_PER_SKILL),
});
export const BundleSchema = z.object({
  format: z.literal(BUNDLE_FORMAT),
  version: z.literal(1),
  exportedAt: z.string(),
  items: z.array(BundleItem).max(500),
  skipped: z.array(z.object({ name: z.string(), path: z.string(), reason: z.string() })).default([]),
});
export type Bundle = z.infer<typeof BundleSchema>;
type Item = z.infer<typeof BundleItem>;

export interface Skipped { name: string; path: string; reason: string }

function layerRoot(ctx: Ctx, layer: Layer): string {
  if (layer === 'project') {
    if (!ctx.projectRoot) throw new HarnessError(400, 'Project file without project');
    return ctx.projectRoot;
  }
  return ctx.configDir;
}

/** Read a file as UTF-8 text, or explain why it cannot travel in a bundle. */
function readTransferable(abs: string): { text: string } | { reason: string } {
  const st = fs.statSync(abs);
  if (st.size > MAX_FILE_BYTES) return { reason: '1MB보다 큼' };
  const buf = fs.readFileSync(abs);
  if (buf.includes(0)) return { reason: '텍스트가 아님' };
  const text = buf.toString('utf-8');
  if (!Buffer.from(text, 'utf-8').equals(buf)) return { reason: '텍스트가 아님' };
  return { text };
}

/** Every file of a skill folder as paths relative to it (SKILL.md first). */
function walkSkill(dir: string, name: string, skipped: Skipped[]): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const visit = (rel: string) => {
    const abs = path.join(dir, ...rel.split('/').filter(Boolean));
    for (const ent of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const childRel = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) { skipped.push({ name, path: childRel + '/', reason: '제외 폴더' }); continue; }
        visit(childRel);
        continue;
      }
      if (!ent.isFile()) continue;
      // Must be addressable as a harness key, otherwise it could not be imported either
      if (!classifyKey(`global:skills/${name}/${childRel}`)) { skipped.push({ name, path: childRel, reason: '지원하지 않는 이름·깊이' }); continue; }
      if (out.length >= MAX_FILES_PER_SKILL) { skipped.push({ name, path: childRel, reason: `파일 ${MAX_FILES_PER_SKILL}개 초과` }); continue; }
      const r = readTransferable(path.join(abs, ent.name));
      if ('reason' in r) { skipped.push({ name, path: childRel, reason: r.reason }); continue; }
      out.push({ path: childRel, text: r.text });
    }
  };
  visit('');
  return out.sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)));
}

/**
 * Bundle the given skill (…/SKILL.md) and command keys of the context.
 * Keys must belong to one layer; other kinds are refused.
 */
export function exportBundle(ctx: Ctx, keys: string[]): Bundle {
  if (keys.length === 0) throw new HarnessError(400, '내보낼 항목을 고르세요');
  const items: Item[] = [];
  const skipped: Skipped[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const c = classifyKey(key);
    if (!c || (c.kind !== 'skill' && c.kind !== 'command') || !c.name) throw new HarnessError(400, `스킬·명령이 아닙니다: ${key}`);
    const root = layerRoot(ctx, c.layer);
    if (c.kind === 'skill') {
      const dir = path.join(root, ...skillsDirRel(c.layer).split('/'), c.name);
      if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new HarnessError(404, `스킬이 없습니다: ${c.name}`);
      const id = `skill:${c.name}`;
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({ kind: 'skill', name: c.name, files: walkSkill(dir, c.name, skipped) });
    } else {
      const prefix = commandsDirRel(c.layer) + '/';
      const rel = c.rel.slice(prefix.length);
      const id = `command:${rel}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const text = readText(path.join(root, ...c.rel.split('/')));
      if (text === null) throw new HarnessError(404, `명령이 없습니다: ${c.name}`);
      items.push({ kind: 'command', name: c.name, files: [{ path: rel, text }] });
    }
  }
  return { format: BUNDLE_FORMAT, version: 1, exportedAt: new Date().toISOString(), items, skipped };
}

export type FileStatus = 'new' | 'same' | 'changed';

export interface PreviewFile {
  key: string;
  /** path inside the skill folder, or the command file path */
  path: string;
  status: FileStatus;
  before: string;
  after: string;
  expectedHash: string;
}

export interface PreviewItem {
  kind: 'skill' | 'command';
  name: string;
  status: FileStatus | 'invalid';
  error: string | null;
  scope: HarnessScope;
  files: PreviewFile[];
  /** files already in the target skill folder that the bundle does not have (kept as they are) */
  extraFiles: string[];
}

function listSkillDir(dir: string): string[] {
  const out: string[] = [];
  const visit = (rel: string) => {
    let ents: fs.Dirent[];
    try { ents = fs.readdirSync(path.join(dir, ...rel.split('/').filter(Boolean)), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) visit(r);
      else if (e.isFile()) out.push(r);
    }
  };
  visit('');
  return out;
}

/** Parse an uploaded bundle; zod errors become a 400 with a readable message. */
export function parseBundle(raw: unknown): Bundle {
  const r = BundleSchema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new HarnessError(400, `AI Office 스킬 파일이 아닙니다${i ? ` (${i.path.join('.') || 'format'}: ${i.message})` : ''}`);
  }
  return r.data;
}

/** Compare a bundle with the target layer, file by file. */
export function previewImport(ctx: Ctx, bundle: Bundle, layer: Layer): PreviewItem[] {
  const root = layerRoot(ctx, layer);
  let defaultScope: HarnessScope = 'global';
  const projectScopes = new Map<string, HarnessScope>();
  if (layer === 'project') {
    const p = ctx.projectId ? getProject(ctx.projectId) : null;
    defaultScope = p?.harnessMode === 'team' ? 'team' : 'personal';
    for (const f of listProjectFiles(root)) if (f.kind === 'skill' || f.kind === 'command') projectScopes.set(f.key, f.scope);
  }

  return bundle.items.map((item): PreviewItem => {
    const base: PreviewItem = { kind: item.kind, name: item.name, status: 'invalid', error: null, scope: defaultScope, files: [], extraFiles: [] };
    if (!isValidName(item.name)) return { ...base, error: '이름은 영문, 숫자, . _ - 만 쓸 수 있습니다' };
    const paths = new Set<string>();
    const files: PreviewFile[] = [];
    for (const f of item.files) {
      const p = f.path.replace(/\\/g, '/');
      if (paths.has(p)) return { ...base, error: `같은 파일이 두 번 있습니다: ${p}` };
      paths.add(p);
      const rel = item.kind === 'skill' ? `${skillsDirRel(layer)}/${item.name}/${p}` : `${commandsDirRel(layer)}/${p}`;
      const key = `${layer}:${rel}`;
      const c = classifyKey(key);
      const ok = c !== null && c.name === item.name
        && (item.kind === 'skill' ? c.kind === 'skill' || c.kind === 'skill-file' : c.kind === 'command');
      if (!ok) return { ...base, error: `잘못된 파일 경로: ${p}` };
      const current = readText(path.join(root, ...rel.split('/')));
      const status: FileStatus = current === null ? 'new' : current === f.text ? 'same' : 'changed';
      files.push({ key, path: p, status, before: current ?? '', after: f.text, expectedHash: hashText(current ?? '') });
    }
    if (item.kind === 'skill' && !paths.has('SKILL.md')) return { ...base, error: 'SKILL.md가 없습니다' };
    if (item.kind === 'command' && files.length !== 1) return { ...base, error: '명령은 파일 하나여야 합니다' };

    const mainKey = files.find((f) => f.path === 'SKILL.md' || item.kind === 'command')?.key ?? '';
    const scope = projectScopes.get(mainKey) ?? defaultScope;
    const status: FileStatus = files.every((f) => f.status === 'new') ? 'new' : files.every((f) => f.status === 'same') ? 'same' : 'changed';
    const extraFiles = item.kind === 'skill'
      ? listSkillDir(path.join(root, ...skillsDirRel(layer).split('/'), item.name)).filter((x) => !paths.has(x)).sort()
      : [];
    return { ...base, status, scope, files, extraFiles };
  });
}

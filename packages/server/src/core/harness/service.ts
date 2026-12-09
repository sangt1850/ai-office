import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../db/index.js';
import { getDataDir } from '../../config.js';
import { eventBus } from '../../event-bus.js';
import { getProject } from '../project-service.js';
import { projectConfigDir } from '../session-service.js';
import { getAccount } from '../account-service.js';
import { ensureLocalIgnored } from '../hook-installer.js';
import { statusService } from '../status-service.js';
import { defaultClaudeConfigDir } from '../../claude/transcript.js';
import {
  classifyKey, hashText, listGlobalFiles, listProjectFiles, readText, resolveKey, skillsDirRel, commandsDirRel,
  type HarnessFile, type HarnessKind, type HarnessScope, type Layer,
} from './files.js';
import { validateFile, estimateTokens, type Issue } from './validate.js';
import { mergeSettings, checkPermission, type Effective, type SettingsSource, type CheckResult } from './effective.js';

export class HarnessError extends Error {
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

export interface Ctx {
  projectId: string | null;
  projectRoot: string | null;
  configDir: string;
}

export type ChangeSource = 'manual' | 'bootstrap' | 'proposal' | 'revert' | 'hook-library' | 'move' | 'status-hook' | 'import' | 'store';

/** Context for a project (its root + the account's config dir) or for the global layer of an account. */
export function contextFor(opts: { projectId?: string | null; accountId?: string | null }): Ctx {
  if (opts.projectId) {
    const p = getProject(opts.projectId);
    if (!p) throw new HarnessError(404, 'Project not found');
    return { projectId: p.id, projectRoot: p.rootPath, configDir: projectConfigDir(p.id) };
  }
  if (opts.accountId) {
    const a = getAccount(opts.accountId);
    if (!a) throw new HarnessError(404, 'Account not found');
    const dir = a.authType === 'login' && a.configDir ? a.configDir : (process.env['CLAUDE_CONFIG_DIR'] ?? defaultClaudeConfigDir());
    return { projectId: null, projectRoot: null, configDir: dir };
  }
  return { projectId: null, projectRoot: null, configDir: process.env['CLAUDE_CONFIG_DIR'] ?? defaultClaudeConfigDir() };
}

function resolve(ctx: Ctx, key: string) {
  const r = resolveKey(key, { projectRoot: ctx.projectRoot ?? undefined, configDir: ctx.configDir });
  if (!r) throw new HarnessError(400, `Not a harness file: ${key}`);
  if (r.layer === 'project' && !ctx.projectRoot) throw new HarnessError(400, 'Project file without project');
  return r;
}

function scopeOf(ctx: Ctx, key: string): HarnessScope {
  const c = classifyKey(key);
  if (!c || c.layer === 'global') return 'global';
  const f = listProjectFiles(ctx.projectRoot!).find((x) => x.key === key);
  if (f) return f.scope;
  return c.rel === 'CLAUDE.local.md' || c.rel === '.claude/settings.local.json' ? 'personal' : 'team';
}

export interface FileView {
  key: string;
  abs: string;
  kind: HarnessKind;
  layer: Layer;
  scope: HarnessScope;
  name: string | null;
  exists: boolean;
  text: string;
  hash: string;
  issues: Issue[];
  tokens: number;
}

export function readFile(ctx: Ctx, key: string): FileView {
  const r = resolve(ctx, key);
  const text = readText(r.abs);
  return {
    key,
    abs: r.abs,
    kind: r.kind,
    layer: r.layer,
    scope: scopeOf(ctx, key),
    name: r.name,
    exists: text !== null,
    text: text ?? '',
    hash: hashText(text ?? ''),
    issues: text === null ? [] : validateFile(r.kind, text, { projectRoot: ctx.projectRoot, name: r.name }),
    tokens: estimateTokens(text ?? ''),
  };
}

export function validateText(ctx: Ctx, key: string, text: string): Issue[] {
  const r = resolve(ctx, key);
  return validateFile(r.kind, text, { projectRoot: ctx.projectRoot, name: r.name });
}

export interface WriteRequest {
  key: string;
  /** null deletes the file */
  text: string | null;
  /** hash of the content the user saw ('' file → hash of '') */
  expectedHash: string;
  reason: string;
  source: ChangeSource;
}

export interface ChangeRecord {
  id: number;
  projectId: string | null;
  configDir: string | null;
  key: string;
  abs: string;
  reason: string;
  source: ChangeSource;
  beforeHash: string;
  afterHash: string;
  at: string;
}

function rowToChange(r: Record<string, unknown>): ChangeRecord {
  return {
    id: Number(r['id']),
    projectId: (r['project_id'] as string | null) ?? null,
    configDir: (r['config_dir'] as string | null) ?? null,
    key: r['file_key'] as string,
    abs: r['abs_path'] as string,
    reason: r['reason'] as string,
    source: r['source'] as ChangeSource,
    beforeHash: r['before_hash'] as string,
    afterHash: r['after_hash'] as string,
    at: r['at'] as string,
  };
}

/** The single write path for harness files: hash check → backup → write → history. */
export function writeFile(ctx: Ctx, req: WriteRequest): ChangeRecord {
  const r = resolve(ctx, req.key);
  const current = readText(r.abs);
  const currentHash = hashText(current ?? '');
  if (currentHash !== req.expectedHash) {
    throw new HarnessError(409, '파일이 그 사이에 바뀌었습니다. 다시 열어서 확인해 주세요.', { currentHash, currentText: current ?? '' });
  }
  if (req.text !== null && r.kind === 'settings' && req.text.trim()) {
    try { JSON.parse(req.text); } catch (err) { throw new HarnessError(422, `JSON 오류: ${(err as Error).message}`); }
  }
  const after = req.text;
  if ((after ?? '') === (current ?? '') && (after === null) === (current === null)) {
    throw new HarnessError(400, '변경 내용이 없습니다');
  }

  const db = getDb();
  const ins = db.prepare(
    `INSERT INTO harness_change (project_id, config_dir, file_key, abs_path, reason, source, before_hash, after_hash, backup_dir) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')`,
  ).run(r.layer === 'project' ? ctx.projectId : null, r.layer === 'global' ? ctx.configDir : null, req.key, r.abs, req.reason.slice(0, 500), req.source, currentHash, hashText(after ?? ''));
  const id = Number(ins.lastInsertRowid);
  const backupDir = path.join(getDataDir(), 'backups', String(id));
  fs.mkdirSync(backupDir, { recursive: true });
  if (current !== null) fs.writeFileSync(path.join(backupDir, 'before'), current, 'utf-8');
  if (after !== null) fs.writeFileSync(path.join(backupDir, 'after'), after, 'utf-8');
  db.prepare(`UPDATE harness_change SET backup_dir = ? WHERE id = ?`).run(backupDir, id);

  if (after === null) {
    fs.rmSync(r.abs, { force: true });
    // remove folders left empty (skill folder, sub-folders, command namespace folder), never the skills/commands root
    if (r.kind === 'skill' || r.kind === 'skill-file' || r.kind === 'command') {
      const layerRoot = r.layer === 'project' ? ctx.projectRoot! : ctx.configDir;
      const stop = path.join(layerRoot, ...(r.kind === 'command' ? commandsDirRel(r.layer) : skillsDirRel(r.layer)).split('/'));
      for (let d = path.dirname(r.abs); d !== stop && d.startsWith(stop + path.sep); d = path.dirname(d)) {
        try { fs.rmdirSync(d); } catch { break; }
      }
    }
  } else {
    fs.mkdirSync(path.dirname(r.abs), { recursive: true });
    fs.writeFileSync(r.abs, after, 'utf-8');
    // Personal-mode agents/skills live in .claude/ but must not be committed
    if (r.layer === 'project' && (r.kind === 'skill' || r.kind === 'skill-file' || r.kind === 'command') && ctx.projectId) {
      const p = getProject(ctx.projectId);
      if (p?.harnessMode === 'personal' && current === null) ensureLocalIgnored(ctx.projectRoot!, [r.rel]);
    }
    if (r.layer === 'project' && (r.rel === 'CLAUDE.local.md' || r.rel === '.claude/settings.local.json')) ensureLocalIgnored(ctx.projectRoot!);
  }

  const row = db.prepare(`SELECT * FROM harness_change WHERE id = ?`).get(id)!;
  const change = rowToChange(row);
  eventBus.emit('ws:broadcast', { type: 'harness.changed', projectId: ctx.projectId, key: req.key, changeId: id });
  return change;
}

export function listChanges(ctx: Ctx, limit = 100): ChangeRecord[] {
  const db = getDb();
  const rows = ctx.projectId
    ? db.prepare(`SELECT * FROM harness_change WHERE project_id = ? OR (project_id IS NULL AND config_dir = ?) ORDER BY id DESC LIMIT ?`).all(ctx.projectId, ctx.configDir, limit)
    : db.prepare(`SELECT * FROM harness_change WHERE project_id IS NULL AND config_dir = ? ORDER BY id DESC LIMIT ?`).all(ctx.configDir, limit);
  return rows.map(rowToChange);
}

export function getChange(id: number): ChangeRecord & { before: string | null; after: string | null } {
  const row = getDb().prepare(`SELECT * FROM harness_change WHERE id = ?`).get(id);
  if (!row) throw new HarnessError(404, 'Change not found');
  const c = rowToChange(row);
  const dir = row['backup_dir'] as string;
  return { ...c, before: readText(path.join(dir, 'before')), after: readText(path.join(dir, 'after')) };
}

/** Undo a change by writing its "before" content as a new change. */
export function revertChange(ctx: Ctx, id: number, expectedHash: string): ChangeRecord {
  const c = getChange(id);
  if (c.projectId && c.projectId !== ctx.projectId) throw new HarnessError(400, 'Change belongs to another project');
  return writeFile(ctx, { key: c.key, text: c.before, expectedHash, reason: `#${id} 되돌리기`, source: 'revert' });
}

/** Move/copy an agent or skill between project and global layers (with collision check). */
export function moveFile(ctx: Ctx, key: string, toKey: string, opts: { keepSource: boolean; reason: string }): { to: ChangeRecord; from: ChangeRecord | null } {
  const src = readFile(ctx, key);
  if (!src.exists) throw new HarnessError(404, 'Source file not found');
  const dst = readFile(ctx, toKey);
  if (dst.kind !== src.kind) throw new HarnessError(400, 'Different file kinds');
  if (dst.exists) throw new HarnessError(409, '같은 이름이 이미 있습니다', { targetText: dst.text, targetHash: dst.hash });
  const to = writeFile(ctx, { key: toKey, text: src.text, expectedHash: hashText(''), reason: opts.reason, source: 'move' });
  const from = opts.keepSource ? null : writeFile(ctx, { key, text: null, expectedHash: src.hash, reason: opts.reason, source: 'move' });
  return { to, from };
}

// ---------------------------------------------------------------------------
// Overview / effective settings
// ---------------------------------------------------------------------------

export interface FileSummary extends HarnessFile {
  issues: Issue[];
  tokens: number;
}

function summarize(ctx: Ctx, f: HarnessFile): FileSummary {
  if (!f.exists) return { ...f, issues: [], tokens: 0 };
  const text = readText(f.abs) ?? '';
  return { ...f, issues: validateFile(f.kind, text, { projectRoot: f.layer === 'project' ? ctx.projectRoot : null, name: f.name }), tokens: estimateTokens(text) };
}

export function listFiles(ctx: Ctx): { project: FileSummary[]; global: FileSummary[]; configDir: string; runningTerminals: number } {
  return {
    project: ctx.projectRoot ? listProjectFiles(ctx.projectRoot).map((f) => summarize(ctx, f)) : [],
    global: listGlobalFiles(ctx.configDir).map((f) => summarize(ctx, f)),
    configDir: ctx.configDir,
    runningTerminals: ctx.projectId ? statusService.list(ctx.projectId).length : statusService.list().length,
  };
}

function settingsSources(ctx: Ctx): { sources: SettingsSource[]; errors: Array<{ key: string; message: string }> } {
  const candidates: Array<{ key: string; label: string; abs: string; baseDir: string }> = [
    { key: 'global:settings.json', label: '전역 settings.json', abs: path.join(ctx.configDir, 'settings.json'), baseDir: ctx.configDir },
  ];
  if (ctx.projectRoot) {
    candidates.push(
      { key: 'project:.claude/settings.json', label: '프로젝트 settings.json', abs: path.join(ctx.projectRoot, '.claude', 'settings.json'), baseDir: ctx.projectRoot },
      { key: 'project:.claude/settings.local.json', label: '개인 settings.local.json', abs: path.join(ctx.projectRoot, '.claude', 'settings.local.json'), baseDir: ctx.projectRoot },
    );
  }
  const sources: SettingsSource[] = [];
  const errors: Array<{ key: string; message: string }> = [];
  for (const c of candidates) {
    const text = readText(c.abs);
    if (text === null || !text.trim()) continue;
    try {
      const data = JSON.parse(text) as unknown;
      if (data && typeof data === 'object' && !Array.isArray(data)) sources.push({ key: c.key, label: c.label, baseDir: c.baseDir, data: data as Record<string, unknown> });
      else errors.push({ key: c.key, message: 'JSON 객체가 아닙니다' });
    } catch (err) {
      errors.push({ key: c.key, message: (err as Error).message });
    }
  }
  return { sources, errors };
}

export function effectiveSettings(ctx: Ctx): Effective & { errors: Array<{ key: string; message: string }> } {
  const { sources, errors } = settingsSources(ctx);
  return { ...mergeSettings(sources), errors };
}

export function checkCommand(ctx: Ctx, request: string): CheckResult {
  const { sources } = settingsSources(ctx);
  const eff = mergeSettings(sources);
  return checkPermission(eff, request, {
    cwd: ctx.projectRoot ?? ctx.configDir,
    baseDirs: Object.fromEntries(sources.map((s) => [s.key, s.baseDir])),
  });
}

/** Add or remove a permission rule in one settings file; returns preview texts (no write). */
export function previewRuleChange(ctx: Ctx, key: string, op: { action: 'add' | 'remove'; kind: 'allow' | 'ask' | 'deny'; rule: string }): { before: string; after: string; hash: string } {
  const f = readFile(ctx, key);
  if (f.kind !== 'settings') throw new HarnessError(400, 'Not a settings file');
  let data: Record<string, unknown> = {};
  if (f.text.trim()) {
    try { data = JSON.parse(f.text) as Record<string, unknown>; } catch (err) { throw new HarnessError(422, `JSON 오류: ${(err as Error).message}`); }
  }
  const perms = { ...((data['permissions'] as Record<string, unknown> | undefined) ?? {}) };
  const list = Array.isArray(perms[op.kind]) ? [...(perms[op.kind] as string[])] : [];
  const rule = op.rule.trim();
  if (!rule) throw new HarnessError(400, '규칙이 비어 있습니다');
  if (op.action === 'add') {
    if (list.includes(rule)) throw new HarnessError(400, '이미 있는 규칙입니다');
    list.push(rule);
  } else {
    const i = list.indexOf(rule);
    if (i < 0) throw new HarnessError(404, '규칙을 찾을 수 없습니다');
    list.splice(i, 1);
  }
  if (list.length) perms[op.kind] = list; else delete perms[op.kind];
  const next = { ...data };
  if (Object.keys(perms).length) next['permissions'] = perms; else delete next['permissions'];
  return { before: f.text, after: Object.keys(next).length ? JSON.stringify(next, null, 2) + '\n' : '', hash: f.hash };
}

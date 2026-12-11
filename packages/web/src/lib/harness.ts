import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { api } from '../api/client';

export type HarnessKind = 'memory' | 'skill' | 'skill-file' | 'command' | 'settings' | 'mcp';
export type HarnessScope = 'global' | 'team' | 'personal';

export interface Issue { level: 'error' | 'warn'; message: string; line: number | null }

export interface FileSummary {
  key: string;
  layer: 'project' | 'global';
  kind: HarnessKind;
  rel: string;
  abs: string;
  scope: HarnessScope;
  exists: boolean;
  name: string | null;
  lines: number;
  bytes: number;
  hash: string;
  mtime: string | null;
  issues: Issue[];
  tokens: number;
}

export interface FileList {
  project: FileSummary[];
  global: FileSummary[];
  configDir: string;
  runningTerminals: number;
}

export interface FileView {
  key: string;
  abs: string;
  kind: HarnessKind;
  layer: 'project' | 'global';
  scope: HarnessScope;
  name: string | null;
  exists: boolean;
  text: string;
  hash: string;
  issues: Issue[];
  tokens: number;
}

export interface ChangeRecord {
  id: number;
  projectId: string | null;
  configDir: string | null;
  key: string;
  abs: string;
  reason: string;
  source: string;
  beforeHash: string;
  afterHash: string;
  at: string;
}

/** Where a harness view reads/writes: a project (project + account global) or the global layer of an account. */
export interface Target { projectId?: string; accountId?: string }

export function qs(t: Target, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (t.projectId) p.set('projectId', t.projectId);
  if (t.accountId) p.set('accountId', t.accountId);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

/** Skill transfer bundle (a JSON file moved between PCs). The server validates it on import. */
export interface SkillBundle {
  format: 'ai-office-skills';
  version: 1;
  exportedAt: string;
  items: Array<{ kind: 'skill' | 'command'; name: string; files: Array<{ path: string; text: string }> }>;
  skipped: Array<{ name: string; path: string; reason: string }>;
}
export type TransferStatus = 'new' | 'same' | 'changed';
export interface ImportPreviewItem {
  kind: 'skill' | 'command';
  name: string;
  status: TransferStatus | 'invalid';
  error: string | null;
  scope: HarnessScope;
  files: Array<{ key: string; path: string; status: TransferStatus; before: string; after: string; expectedHash: string }>;
  extraFiles: string[];
}

/** Skill store (`skill-store/` in the AI Office repo) */
export interface StoreItem {
  id: string;
  kind: 'skill' | 'command';
  name: string;
  key: string;
  files: Array<{ key: string; path: string; bytes: number; hash: string }>;
  bytes: number;
  savedAt: string;
}

export const EMPTY_HASH = 'e3b0c44298fc1c149afbf4c8996fb924';

/** Harness map: what Claude Code reads in a project (server core/harness/map.ts) */
export type MapGroup = 'memory' | 'skill' | 'hook' | 'permission' | 'mcp' | 'plugin';
export type MapLoad = 'always' | 'folder' | 'call' | 'none';
export interface MapItem {
  id: string;
  group: MapGroup;
  label: string;
  detail: string | null;
  key: string | null;
  source: 'global' | 'team' | 'personal' | 'plugin' | 'app';
  load: MapLoad;
  tokens: number;
  exists: boolean;
  usage: { count: number; last: string | null } | null;
  changedOutsideApp: boolean;
  mtime: string | null;
  note: string | null;
  parent: string | null;
}
export interface HarnessMap {
  configDir: string;
  items: MapItem[];
  totals: { alwaysTokens: number; folderTokens: number; usageDays: number; sessions: number };
  permissions: { allow: number; ask: number; deny: number; defaultMode: string | null; denials7d: number | null };
  errors: Array<{ key: string; message: string }>;
}

export interface AskResult { prompt: string; full: string; file: string | null; terminal: { ptyId: string } | null }

export type ComparedFile = 'CLAUDE.md' | 'settings.json';
export interface AccountDir {
  configDir: string;
  isDefault: boolean;
  accounts: Array<{ id: string | null; name: string }>;
  files: Record<ComparedFile, { exists: boolean; hash: string; lines: number; mtime: string | null; link: boolean }>;
}

export const harnessApi = {
  files: (t: Target) => api<FileList>(`/api/harness/files?${qs(t)}`),
  map: (t: Target) => api<HarnessMap>(`/api/harness/map?${qs(t)}`),
  ask: (body: { projectId: string; request: string; keys?: string[]; proposalId?: number | null; open: boolean }) =>
    api<AskResult>('/api/harness/ask-terminal', { method: 'POST', body: JSON.stringify(body) }),
  accountsCompare: () => api<{ dirs: AccountDir[]; differs: ComparedFile[] }>('/api/harness/accounts-compare'),
  file: (t: Target, key: string) => api<FileView>(`/api/harness/file?${qs(t, { key })}`),
  validate: (t: Target, key: string, text: string) => api<{ issues: Issue[] }>('/api/harness/validate', { method: 'POST', body: JSON.stringify({ ...t, key, text }) }),
  write: (t: Target, key: string, text: string | null, expectedHash: string, reason: string, source = 'manual') =>
    api<ChangeRecord>('/api/harness/write', { method: 'POST', body: JSON.stringify({ ...t, key, text, expectedHash, reason, source }) }),
  changes: (t: Target) => api<ChangeRecord[]>(`/api/harness/changes?${qs(t)}`),
  change: (id: number) => api<ChangeRecord & { before: string | null; after: string | null }>(`/api/harness/changes/${id}`),
  revert: (t: Target, id: number, expectedHash: string) => api<ChangeRecord>(`/api/harness/changes/${id}/revert`, { method: 'POST', body: JSON.stringify({ ...t, expectedHash }) }),
  move: (t: Target, key: string, toKey: string, keepSource: boolean, reason: string) =>
    api('/api/harness/move', { method: 'POST', body: JSON.stringify({ ...t, key, toKey, keepSource, reason }) }),
  exportSkills: (t: Target, keys: string[]) => api<SkillBundle>('/api/harness/export', { method: 'POST', body: JSON.stringify({ ...t, keys }) }),
  importPreview: (t: Target, layer: 'project' | 'global', bundle: unknown) =>
    api<{ items: ImportPreviewItem[] }>('/api/harness/import-preview', { method: 'POST', body: JSON.stringify({ ...t, layer, bundle }) }),
  effective: (t: Target) => api<Effective>(`/api/harness/effective?${qs(t)}`),
  check: (t: Target, request: string) => api<CheckResult>('/api/harness/check', { method: 'POST', body: JSON.stringify({ ...t, request }) }),
  rulePreview: (t: Target, key: string, action: 'add' | 'remove', kind: 'allow' | 'ask' | 'deny', rule: string) =>
    api<{ before: string; after: string; hash: string }>('/api/harness/rule-preview', { method: 'POST', body: JSON.stringify({ ...t, key, action, kind, rule }) }),
  assistMessages: (threadKey: string) => api<AssistMessage[]>(`/api/harness/assist?threadKey=${encodeURIComponent(threadKey)}`),
  assistClear: (threadKey: string) => api(`/api/harness/assist?threadKey=${encodeURIComponent(threadKey)}`, { method: 'DELETE' }),
  assist: (t: Target, body: { threadKey: string; key: string; draft: string; message: string; model?: string; context?: string; readDirs?: string[] }) =>
    api<{ reply: string; draft: string | null; draftVersion: number | null; messages: AssistMessage[] }>('/api/harness/assist', { method: 'POST', body: JSON.stringify({ ...t, ...body }) }),
};

export const skillStoreApi = {
  list: () => api<{ dir: string; items: StoreItem[] }>('/api/skill-store'),
  bundle: (ids?: string[]) => api<SkillBundle>('/api/skill-store/bundle', { method: 'POST', body: JSON.stringify(ids ? { ids } : {}) }),
  uploadPreview: (t: Target, keys: string[]) =>
    api<{ items: ImportPreviewItem[]; skipped: SkillBundle['skipped'] }>('/api/skill-store/upload-preview', { method: 'POST', body: JSON.stringify({ ...t, keys }) }),
  write: (key: string, text: string | null, expectedHash: string, reason: string) =>
    api<ChangeRecord>('/api/skill-store/write', { method: 'POST', body: JSON.stringify({ key, text, expectedHash, reason }) }),
};

export interface EffectiveRule { kind: 'allow' | 'ask' | 'deny'; rule: string; sourceKey: string; sourceLabel: string }
export interface Effective {
  rules: EffectiveRule[];
  values: Array<{ key: string; value: unknown; sourceKey: string; sourceLabel: string; overridden: Array<{ value: unknown; sourceKey: string; sourceLabel: string }> }>;
  defaultMode: string | null;
  errors: Array<{ key: string; message: string }>;
}
export interface CheckResult { decision: 'allow' | 'ask' | 'deny' | 'default'; rule: EffectiveRule | null }
export interface AssistMessage { id: number; role: 'user' | 'assistant'; text: string; draft: string | null; draftVersion: number | null; at: string }

/** Parse an error thrown by api() into {status-ish message, extra} */
export function apiError(err: unknown): { message: string; data: Record<string, unknown> } {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    return { message: typeof j['error'] === 'string' ? j['error'] : raw, data: j };
  } catch {
    return { message: raw, data: {} };
  }
}

// --- frontmatter ------------------------------------------------------------

export interface Doc { data: Record<string, unknown>; body: string; error: string | null; has: boolean }

const FM = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export function parseDoc(text: string): Doc {
  const m = FM.exec(text);
  if (!m) return { data: {}, body: text, error: null, has: false };
  try {
    const d = parseYaml(m[1] ?? '') as unknown;
    if (d === null || d === undefined) return { data: {}, body: text.slice(m[0].length), error: null, has: true };
    if (typeof d !== 'object' || Array.isArray(d)) return { data: {}, body: text.slice(m[0].length), error: 'frontmatter 형식 오류', has: true };
    return { data: d as Record<string, unknown>, body: text.slice(m[0].length), error: null, has: true };
  } catch (e) {
    return { data: {}, body: text.slice(m[0].length), error: (e as Error).message.split('\n')[0] ?? 'YAML 오류', has: true };
  }
}

/**
 * Serialize frontmatter + body. Keys with undefined/empty-string values are dropped; unknown keys are kept.
 * optionalFrontmatter: write the body alone when no keys are left (commands do not need frontmatter).
 */
export function buildDoc(data: Record<string, unknown>, body: string, opts: { optionalFrontmatter?: boolean } = {}): string {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    clean[k] = v;
  }
  const b = body.replace(/^\r?\n/, '');
  if (opts.optionalFrontmatter && Object.keys(clean).length === 0) return b;
  const yaml = stringifyYaml(clean, { lineWidth: 0 }).trimEnd();
  return `---\n${yaml}\n---\n${b.endsWith('\n') || b === '' ? b : b + '\n'}`;
}

/** "Read, Grep" | ["Read","Grep"] → string[] */
export function toolsList(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string').map((s) => s.trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  return [];
}

export const SCOPE_LABEL: Record<HarnessScope, string> = { team: '팀', personal: '개인', global: '전역' };

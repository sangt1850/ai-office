/**
 * Skill store: a folder inside the AI Office repository (`skill-store/`) that holds skills and
 * commands as plain files, laid out like a Claude config dir (skills/<name>/…, commands/<name>.md).
 * Because it lives in the repo, committing and pushing it is how skills reach another PC.
 *
 * Reading is here; every write goes through the harness `writeFile` with the store as the "config dir"
 * (hash check, backup, change history), so the store follows the same approve-then-write rules.
 */
import fs from 'node:fs';
import path from 'node:path';
import { classifyKey, hashText, listGlobalFiles, readText, skillsDirRel } from './harness/files.js';
import type { Ctx } from './harness/service.js';

/** Repo root is four levels above this file (packages/server/src/core). `AI_OFFICE_SKILL_STORE` overrides (tests, E2E). */
export function storeDir(): string {
  const override = process.env['AI_OFFICE_SKILL_STORE'];
  if (override) return path.resolve(override);
  return path.resolve(import.meta.dirname, '..', '..', '..', '..', 'skill-store');
}

export function storeCtx(): Ctx {
  return { projectId: null, projectRoot: null, configDir: storeDir() };
}

export interface StoreFile { key: string; path: string; bytes: number; hash: string }
export interface StoreItem {
  /** `skill:<name>` or `command:<path under commands/>` */
  id: string;
  kind: 'skill' | 'command';
  name: string;
  /** key of the main file (SKILL.md or the command file) */
  key: string;
  files: StoreFile[];
  bytes: number;
  savedAt: string;
}

function walk(dir: string): string[] {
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
  return out.sort((a, b) => (a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b)));
}

function describeFile(root: string, key: string, rel: string): { file: StoreFile; mtime: number } | null {
  const abs = path.join(root, ...rel.split('/'));
  const text = readText(abs);
  if (text === null) return null;
  const st = fs.statSync(abs);
  return { file: { key, path: rel, bytes: st.size, hash: hashText(text) }, mtime: st.mtimeMs };
}

export function listStore(): { dir: string; items: StoreItem[] } {
  const dir = storeDir();
  const items: StoreItem[] = [];
  for (const f of listGlobalFiles(dir)) {
    if (!f.exists || (f.kind !== 'skill' && f.kind !== 'command') || !f.name) continue;
    const files: StoreFile[] = [];
    let newest = f.mtime ? Date.parse(f.mtime) : 0;
    if (f.kind === 'skill') {
      const skillRoot = path.join(dir, ...skillsDirRel('global').split('/'), f.name);
      for (const rel of walk(skillRoot)) {
        const key = `global:skills/${f.name}/${rel}`;
        if (!classifyKey(key)) continue;
        const d = describeFile(skillRoot, key, rel);
        if (d) { files.push(d.file); newest = Math.max(newest, d.mtime); }
      }
    } else {
      const rel = f.rel.slice('commands/'.length);
      const d = describeFile(path.join(dir, 'commands'), f.key, rel);
      if (d) { files.push(d.file); newest = Math.max(newest, d.mtime); }
    }
    if (files.length === 0) continue;
    items.push({
      id: f.kind === 'skill' ? `skill:${f.name}` : `command:${f.rel.slice('commands/'.length)}`,
      kind: f.kind,
      name: f.name,
      key: f.key,
      files,
      bytes: files.reduce((n, x) => n + x.bytes, 0),
      savedAt: new Date(newest || Date.now()).toISOString(),
    });
  }
  return { dir, items: items.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)) };
}

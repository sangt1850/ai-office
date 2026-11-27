/**
 * My library: reusable skills and rule lines saved under <dataDir>/library
 * and copied into other projects through the normal diff → approve → write path.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from '../config.js';
import { getProject } from './project-service.js';
import { readText, hashText, isValidName } from './harness/files.js';
import { insertRuleLine } from './ratchet.js';

export type LibraryKind = 'skill' | 'rule';

export interface LibraryItem { kind: LibraryKind; name: string; text: string; savedAt: string }

const DIRS: Record<LibraryKind, string> = { skill: 'skills', rule: 'rules' };

function dir(kind: LibraryKind): string {
  const d = path.join(getDataDir(), 'library', DIRS[kind]);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function check(kind: LibraryKind, name: string): void {
  if (!DIRS[kind]) throw Object.assign(new Error('Unknown kind'), { status: 400 });
  if (!isValidName(name)) throw Object.assign(new Error('이름은 영문, 숫자, . _ - 만 쓸 수 있습니다'), { status: 400 });
}

export function listLibrary(): LibraryItem[] {
  const out: LibraryItem[] = [];
  for (const kind of Object.keys(DIRS) as LibraryKind[]) {
    for (const f of fs.readdirSync(dir(kind))) {
      if (!f.endsWith('.md')) continue;
      const p = path.join(dir(kind), f);
      out.push({ kind, name: f.slice(0, -3), text: fs.readFileSync(p, 'utf-8'), savedAt: fs.statSync(p).mtime.toISOString() });
    }
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

export function saveItem(kind: LibraryKind, name: string, text: string, overwrite = false): LibraryItem {
  check(kind, name);
  if (!text.trim()) throw Object.assign(new Error('내용이 비어 있습니다'), { status: 400 });
  if (kind === 'rule' && /\n/.test(text.trim())) throw Object.assign(new Error('규칙은 한 줄이어야 합니다'), { status: 400 });
  const p = path.join(dir(kind), `${name}.md`);
  if (fs.existsSync(p) && !overwrite) throw Object.assign(new Error('같은 이름이 라이브러리에 있습니다'), { status: 409 });
  fs.writeFileSync(p, kind === 'rule' ? text.trim() + '\n' : text, 'utf-8');
  return { kind, name, text: fs.readFileSync(p, 'utf-8'), savedAt: new Date().toISOString() };
}

export function deleteItem(kind: LibraryKind, name: string): void {
  check(kind, name);
  const p = path.join(dir(kind), `${name}.md`);
  if (!fs.existsSync(p)) throw Object.assign(new Error('Not found'), { status: 404 });
  fs.rmSync(p);
}

/** Preview copying an item into a project (no write). */
export function previewCopy(kind: LibraryKind, name: string, projectId: string): { key: string; before: string; after: string; hash: string; scope: 'team' | 'personal' } {
  check(kind, name);
  const p = getProject(projectId);
  if (!p) throw Object.assign(new Error('Project not found'), { status: 404 });
  const src = readText(path.join(dir(kind), `${name}.md`));
  if (src === null) throw Object.assign(new Error('Not found'), { status: 404 });
  const personal = p.harnessMode === 'personal';
  if (kind === 'rule') {
    const rel = fs.existsSync(path.join(p.rootPath, 'CLAUDE.md')) ? 'CLAUDE.md' : personal ? 'CLAUDE.local.md' : 'CLAUDE.md';
    const before = readText(path.join(p.rootPath, rel)) ?? '';
    const line = src.trim().replace(/^[-*]\s+/, '');
    if (before.includes(line)) throw Object.assign(new Error('이미 같은 규칙이 있습니다'), { status: 409 });
    return { key: `project:${rel}`, before, after: insertRuleLine(before, line), hash: hashText(before), scope: rel === 'CLAUDE.local.md' ? 'personal' : 'team' };
  }
  const rel = `.claude/skills/${name}/SKILL.md`;
  const before = readText(path.join(p.rootPath, ...rel.split('/'))) ?? '';
  if (before) throw Object.assign(new Error('프로젝트에 같은 이름이 이미 있습니다'), { status: 409 });
  return { key: `project:${rel}`, before: '', after: src, hash: hashText(''), scope: personal ? 'personal' : 'team' };
}

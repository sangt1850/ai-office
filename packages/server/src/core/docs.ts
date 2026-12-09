/**
 * Project documents (read-only): markdown, PDF, images and text files found in
 * `docs/` folders (root or one level down, e.g. `be/docs`) and markdown files at
 * the project root. The app never writes these files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getProject } from './project-service.js';

export type DocKind = 'markdown' | 'pdf' | 'image' | 'text';

export interface DocFile {
  /** project-relative, forward slashes */
  path: string;
  name: string;
  kind: DocKind;
  size: number;
  mtime: string;
}

const KINDS: Record<string, DocKind> = {
  '.md': 'markdown', '.markdown': 'markdown', '.mdx': 'markdown',
  '.pdf': 'pdf',
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.gif': 'image', '.webp': 'image', '.svg': 'image', '.bmp': 'image',
  '.txt': 'text', '.log': 'text',
};

export const CONTENT_TYPES: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8', '.markdown': 'text/markdown; charset=utf-8', '.mdx': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
  '.txt': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8',
};

const DOC_DIRS = new Set(['docs', 'doc']);
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'out', 'coverage', '.next', 'vendor']);
const MAX_FILES = 3000;
const MAX_DEPTH = 8;

export class DocError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function kindOf(file: string): DocKind | null {
  return KINDS[path.extname(file).toLowerCase()] ?? null;
}

function projectRoot(projectId: string): string {
  const p = getProject(projectId);
  if (!p) throw new DocError('프로젝트를 찾을 수 없습니다', 404);
  return path.resolve(p.rootPath);
}

const toRel = (root: string, abs: string) => path.relative(root, abs).split(path.sep).join('/');

function entry(root: string, abs: string, st: fs.Stats): DocFile | null {
  const kind = kindOf(abs);
  if (!kind) return null;
  return { path: toRel(root, abs), name: path.basename(abs), kind, size: st.size, mtime: st.mtime.toISOString() };
}

function readDir(dir: string): fs.Dirent[] {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

/** Every document under a docs folder (recursive). */
function walk(root: string, dir: string, depth: number, out: DocFile[]): void {
  if (depth > MAX_DEPTH) return;
  for (const d of readDir(dir)) {
    if (out.length >= MAX_FILES) return;
    if (d.name.startsWith('.') || SKIP.has(d.name)) continue;
    const abs = path.join(dir, d.name);
    if (d.isDirectory()) walk(root, abs, depth + 1, out);
    else if (d.isFile()) {
      try { const e = entry(root, abs, fs.statSync(abs)); if (e) out.push(e); } catch { /* vanished */ }
    }
  }
}

export function listDocs(projectId: string): { root: string; files: DocFile[] } {
  const root = projectRoot(projectId);
  const out: DocFile[] = [];
  // markdown at the project root (README, CHANGELOG, ...)
  for (const d of readDir(root)) {
    if (d.isFile() && !d.name.startsWith('.') && kindOf(d.name) === 'markdown') {
      const abs = path.join(root, d.name);
      try { const e = entry(root, abs, fs.statSync(abs)); if (e) out.push(e); } catch { /* vanished */ }
    }
  }
  // docs folders: root/docs and root/<sub>/docs
  const docDirs: string[] = [];
  for (const d of readDir(root)) {
    if (!d.isDirectory() || d.name.startsWith('.') || SKIP.has(d.name)) continue;
    if (DOC_DIRS.has(d.name.toLowerCase())) { docDirs.push(path.join(root, d.name)); continue; }
    for (const s of readDir(path.join(root, d.name))) {
      if (s.isDirectory() && DOC_DIRS.has(s.name.toLowerCase())) docDirs.push(path.join(root, d.name, s.name));
    }
  }
  for (const dir of docDirs) walk(root, dir, 0, out);
  // root files first, then folders in path order
  const depth = (f: DocFile) => (f.path.includes('/') ? 1 : 0);
  out.sort((a, b) => depth(a) - depth(b) || a.path.localeCompare(b.path, 'en'));
  return { root, files: out };
}

/**
 * Resolve a client path to a document file inside the project. Accepts any
 * document-type file inside the project (markdown may link to images outside
 * docs/), but never outside the root, never dot folders, and never through a
 * link that leaves the root.
 */
export function resolveDoc(projectId: string, rel: string): { abs: string; ext: string; size: number } {
  const root = projectRoot(projectId);
  const f = rel.replace(/\\/g, '/');
  const parts = f.split('/');
  if (!f || f.startsWith('/') || /^[A-Za-z]:/.test(f) || f.includes('\0') || parts.some((s) => s === '' || s === '.' || s === '..')) {
    throw new DocError(`잘못된 경로: ${rel}`);
  }
  if (parts.slice(0, -1).some((s) => s.startsWith('.') || s === 'node_modules')) throw new DocError('열 수 없는 위치입니다', 403);
  const ext = path.extname(f).toLowerCase();
  if (!KINDS[ext]) throw new DocError('지원하지 않는 파일 형식입니다', 415);
  const abs = path.resolve(root, ...parts);
  let real: string;
  let realRoot: string;
  try { real = fs.realpathSync.native(abs); realRoot = fs.realpathSync.native(root); } catch { throw new DocError('파일이 없습니다', 404); }
  const inside = (p: string, r: string) => {
    const a = process.platform === 'win32' ? p.toLowerCase() : p;
    const b = process.platform === 'win32' ? r.toLowerCase() : r;
    return a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
  };
  if (!inside(real, realRoot)) throw new DocError('프로젝트 밖의 파일입니다', 403);
  const st = fs.statSync(real);
  if (!st.isFile()) throw new DocError('파일이 아닙니다', 404);
  return { abs: real, ext, size: st.size };
}

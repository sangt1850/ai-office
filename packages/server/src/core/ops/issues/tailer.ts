/**
 * Follow registered log files (and dev server output) and feed the issue store.
 * Only offsets are stored; the log itself is never copied or modified.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDb } from '../../../db/index.js';
import { eventBus } from '../../../event-bus.js';
import { getProject } from '../../project-service.js';
import { RecordAssembler, classify, type SourceKind } from './parse.js';
import { ingest, deleteProjectIssues, pruneEvents } from './store.js';

export interface LogSource {
  id: string;
  projectId: string;
  path: string;
  kind: SourceKind;
  enabled: boolean;
  offset: number;
  size: number | null;
  lastReadAt: string | null;
  error: string | null;
}

export const SourceInputSchema = z.object({
  projectId: z.string().min(1),
  path: z.string().trim().min(1).max(1000),
  kind: z.enum(['error', 'app', 'jdbc']),
  /** Where to start: only new lines (default) or the last 2 MB already in the file. */
  start: z.enum(['end', 'tail']).default('end'),
});

const POLL_MS = Number(process.env['AIOFFICE_LOG_POLL_MS']) || 2000;
const READ_CHUNK = 4 * 1024 * 1024;
const TAIL_BYTES = 2 * 1024 * 1024;
const IDLE_FLUSH_MS = 1500;

function fail(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

function rowToSource(r: Record<string, unknown>): LogSource {
  let size: number | null = null;
  try { size = fs.statSync(String(r['path'])).size; } catch { size = null; }
  return {
    id: String(r['id']), projectId: String(r['project_id']), path: String(r['path']), kind: String(r['kind']) as SourceKind,
    enabled: Number(r['enabled']) === 1, offset: Number(r['offset']), size,
    lastReadAt: r['last_read_at'] === null ? null : String(r['last_read_at']), error: r['error'] === null ? null : String(r['error']),
  };
}

export function listSources(projectId?: string): LogSource[] {
  const db = getDb();
  const rows = projectId ? db.prepare('SELECT * FROM log_source WHERE project_id = ? ORDER BY path').all(projectId) : db.prepare('SELECT * FROM log_source ORDER BY project_id, path').all();
  return rows.map(rowToSource);
}

export function addSource(input: z.infer<typeof SourceInputSchema>): LogSource {
  const project = getProject(input.projectId);
  if (!project) throw fail('Project not found', 404);
  const abs = path.resolve(path.isAbsolute(input.path) ? input.path : path.join(project.rootPath, input.path));
  let st: fs.Stats;
  try { st = fs.statSync(abs); } catch { throw fail(`파일이 없습니다: ${abs}`, 400); }
  if (!st.isFile()) throw fail(`파일이 아닙니다: ${abs}`, 400);
  if (getDb().prepare('SELECT 1 FROM log_source WHERE project_id = ? AND path = ?').get(input.projectId, abs)) throw fail('이미 등록된 로그입니다', 409);
  const id = randomUUID();
  const offset = input.start === 'tail' ? Math.max(0, st.size - TAIL_BYTES) : st.size;
  getDb().prepare('INSERT INTO log_source (id, project_id, path, kind, offset, inode) VALUES (?, ?, ?, ?, ?, ?)').run(id, input.projectId, abs, input.kind, offset, String(st.ino));
  eventBus.emit('ws:broadcast', { type: 'ops.log-sources' });
  // A mid-file start may land inside a record: skip to the next line
  if (offset > 0 && input.start === 'tail') skipPartialLine(id, abs, offset);
  void pollOne(id);
  return listSources().find((s) => s.id === id)!;
}

function skipPartialLine(id: string, file: string, offset: number): void {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, offset);
    fs.closeSync(fd);
    const nl = buf.subarray(0, n).indexOf(10);
    if (nl >= 0) getDb().prepare('UPDATE log_source SET offset = ? WHERE id = ?').run(offset + nl + 1, id);
  } catch { /* ignore */ }
}

export function updateSource(id: string, patch: { enabled?: boolean; kind?: SourceKind }): LogSource {
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM log_source WHERE id = ?').get(id)) throw fail('Log source not found', 404);
  if (patch.enabled !== undefined) db.prepare('UPDATE log_source SET enabled = ? WHERE id = ?').run(patch.enabled ? 1 : 0, id);
  if (patch.kind !== undefined) db.prepare('UPDATE log_source SET kind = ? WHERE id = ?').run(patch.kind, id);
  assemblers.delete(id);
  eventBus.emit('ws:broadcast', { type: 'ops.log-sources' });
  return listSources().find((s) => s.id === id)!;
}

export function deleteSource(id: string): void {
  getDb().prepare('DELETE FROM log_source WHERE id = ?').run(id);
  assemblers.delete(id);
  eventBus.emit('ws:broadcast', { type: 'ops.log-sources' });
}

// ── reading ──

const assemblers = new Map<string, { asm: RecordAssembler; partial: Buffer }>();

function sourceLabel(file: string): string {
  return path.basename(file);
}

function assemblerFor(src: { id: string; projectId: string; path: string; kind: SourceKind }) {
  let a = assemblers.get(src.id);
  if (!a) {
    const label = sourceLabel(src.path);
    const asm = new RecordAssembler((rec) => {
      const parsed = classify(rec, src.kind);
      if (parsed) {
        try { ingest(src.projectId, parsed, label); } catch { /* db closed */ }
      }
    });
    a = { asm, partial: Buffer.alloc(0) };
    assemblers.set(src.id, a);
  }
  return a;
}

const inflight = new Map<string, Promise<void>>();

/** Read new lines of one source. A call during a running read waits for that read. */
export function pollOne(id: string): Promise<void> {
  const running = inflight.get(id);
  if (running) return running;
  const p = readOnce(id).finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

async function readOnce(id: string): Promise<void> {
  try {
    const r = getDb().prepare('SELECT * FROM log_source WHERE id = ?').get(id);
    if (!r || Number(r['enabled']) !== 1) return;
    const src = { id, projectId: String(r['project_id']), path: String(r['path']), kind: String(r['kind']) as SourceKind };
    let offset = Number(r['offset']);
    const a = assemblerFor(src);
    let st: fs.Stats;
    try { st = await fs.promises.stat(src.path); } catch {
      getDb().prepare(`UPDATE log_source SET error = ? WHERE id = ?`).run('파일을 찾을 수 없습니다 (이동·삭제됨?)', id);
      return;
    }
    const inode = String(st.ino);
    // Rolled over (renamed + new file) or truncated: start from the beginning
    if ((r['inode'] && String(r['inode']) !== inode) || st.size < offset) {
      a.asm.flush();
      a.partial = Buffer.alloc(0);
      offset = 0;
    }
    if (st.size > offset) {
      const len = Math.min(READ_CHUNK, st.size - offset);
      const fh = await fs.promises.open(src.path, 'r');
      const buf = Buffer.alloc(len);
      try { await fh.read(buf, 0, len, offset); } finally { await fh.close(); }
      let data = a.partial.length ? Buffer.concat([a.partial, buf]) : buf;
      const lastNl = data.lastIndexOf(10);
      if (lastNl < 0) {
        a.partial = data;
      } else {
        a.partial = Buffer.from(data.subarray(lastNl + 1));
        data = data.subarray(0, lastNl);
        for (const line of data.toString('utf-8').split('\n')) a.asm.push(line);
      }
      offset += len;
    } else if (a.asm.idleMs() >= IDLE_FLUSH_MS) {
      a.asm.flush();
    }
    getDb().prepare(`UPDATE log_source SET offset = ?, inode = ?, last_read_at = datetime('now'), error = NULL WHERE id = ?`).run(offset, inode, id);
  } catch (e) {
    try { getDb().prepare('UPDATE log_source SET error = ? WHERE id = ?').run(e instanceof Error ? e.message : String(e), id); } catch { /* ignore */ }
  }
}

/** Read all sources until nothing is pending (tests). */
export async function pollAll(): Promise<void> {
  for (const s of listSources()) if (s.enabled) await pollOne(s.id);
}

export function flushAll(): void {
  for (const a of assemblers.values()) a.asm.flush();
  for (const a of devAssemblers.values()) a.flush();
}

let timer: NodeJS.Timeout | null = null;
let pruneTimer: NodeJS.Timeout | null = null;

export function startTailer(): void {
  if (timer) return;
  timer = setInterval(() => { void pollAll().catch(() => {}); for (const a of devAssemblers.values()) if (a.idleMs() >= IDLE_FLUSH_MS) a.flush(); }, POLL_MS);
  timer.unref();
  pruneTimer = setInterval(() => { try { pruneEvents(30); } catch { /* ignore */ } }, 3600_000);
  pruneTimer.unref();
}

export function stopTailer(): void {
  if (timer) clearInterval(timer);
  if (pruneTimer) clearInterval(pruneTimer);
  timer = null;
  pruneTimer = null;
}

// ── dev server output ──

const devAssemblers = new Map<string, RecordAssembler>();
eventBus.on('devserver:line', (payload) => {
  const p = payload as { profileId: string; projectId: string | null; text: string };
  if (!p.projectId) return;
  let asm = devAssemblers.get(p.profileId);
  if (!asm) {
    const projectId = p.projectId;
    asm = new RecordAssembler((rec) => {
      const parsed = classify(rec, 'app');
      if (parsed) {
        try { ingest(projectId, parsed, '개발 서버 출력'); } catch { /* db closed */ }
      }
    });
    devAssemblers.set(p.profileId, asm);
  }
  asm.push(p.text);
});

// Project removed → its sources and issues go too
eventBus.on('ws:broadcast', (payload) => {
  const p = payload as { type?: string; id?: string };
  if (p.type !== 'project.deleted' || !p.id) return;
  try {
    for (const s of listSources(p.id)) deleteSource(s.id);
    deleteProjectIssues(p.id);
  } catch { /* db closed */ }
});

// ── suggestions ──

const SKIP = new Set(['node_modules', '.git', 'target', 'build', 'dist', '.gradle', '.idea', '.next', 'out', 'coverage', 'old', 'archive']);

export function guessKind(file: string): SourceKind {
  const n = path.basename(file).toLowerCase();
  if (/jdbc|sql|query/.test(n)) return 'jdbc';
  if (/error|err\.|exception/.test(n)) return 'error';
  return 'app';
}

/** *.log files in the project (recently modified first), not yet registered. */
export function suggestSources(projectId: string): { path: string; rel: string; kind: SourceKind; size: number; modified: number }[] {
  const project = getProject(projectId);
  if (!project) throw fail('Project not found', 404);
  const registered = new Set(listSources(projectId).map((s) => path.resolve(s.path).toLowerCase()));
  const out: { path: string; rel: string; kind: SourceKind; size: number; modified: number }[] = [];
  const visit = (dir: string, depth: number) => {
    if (depth > 6 || out.length > 200) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && !SKIP.has(e.name)) visit(full, depth + 1);
      } else if (e.isFile() && /\.log$/i.test(e.name) && !registered.has(full.toLowerCase())) {
        try {
          const st = fs.statSync(full);
          out.push({ path: full, rel: path.relative(project.rootPath, full).replace(/\\/g, '/'), kind: guessKind(full), size: st.size, modified: st.mtimeMs });
        } catch { /* gone */ }
      }
    }
  };
  visit(project.rootPath, 0);
  const order: Record<SourceKind, number> = { error: 0, jdbc: 1, app: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || b.modified - a.modified).slice(0, 30);
}

/**
 * Folder sizes for the disk screen (ARCHITECTURE 15). Runs only when asked,
 * in the background, never follows symlinks, and never deletes anything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../db/index.js';
import { getDataDir } from '../../config.js';
import { eventBus } from '../../event-bus.js';
import { listProjects } from '../project-service.js';
import { defaultClaudeConfigDir } from '../../claude/transcript.js';

/** Folder names that are usually safe to rebuild/clean and tend to be big. */
export const HEAVY_DIRS = new Set(['node_modules', 'target', 'build', 'dist', '.gradle', '.next', '.nuxt', '.turbo', '.cache', 'logs', 'coverage', '.venv', 'venv', '__pycache__', 'out']);

export interface ScanTarget { target: string; label: string; kind: 'project' | 'claude' | 'app'; projectId: string | null }
export interface BreakdownItem { path: string; name: string; bytes: number; files: number }
export interface ScanResult extends ScanTarget {
  bytes: number;
  files: number;
  breakdown: BreakdownItem[];
  truncated: boolean;
  error: string | null;
  durationMs: number;
  scannedAt: string;
}

const MAX_ENTRIES = 2_000_000;
const MAX_MS = 5 * 60_000;

/** Walk a folder; bytes under a heavy folder count toward that folder in the breakdown. */
export async function measureFolder(root: string, opts: { maxEntries?: number; maxMs?: number } = {}): Promise<{ bytes: number; files: number; breakdown: BreakdownItem[]; truncated: boolean }> {
  const maxEntries = opts.maxEntries ?? MAX_ENTRIES;
  const deadline = Date.now() + (opts.maxMs ?? MAX_MS);
  const heavy = new Map<string, BreakdownItem>();
  let bytes = 0;
  let files = 0;
  let seen = 0;
  let truncated = false;
  // stack of [dir, heavy owner or null]
  const stack: [string, BreakdownItem | null][] = [[root, null]];
  while (stack.length) {
    const [dir, owner] = stack.pop()!;
    let handle: fs.Dir;
    try { handle = await fs.promises.opendir(dir); } catch { continue; }
    try {
      for await (const ent of handle) {
        seen += 1;
        if (seen > maxEntries || (seen % 2000 === 0 && Date.now() > deadline)) { truncated = true; break; }
        const full = path.join(dir, ent.name);
        if (ent.isSymbolicLink()) continue;
        if (ent.isDirectory()) {
          let nextOwner = owner;
          if (!owner && HEAVY_DIRS.has(ent.name)) {
            nextOwner = { path: full, name: path.relative(root, full).replace(/\\/g, '/'), bytes: 0, files: 0 };
            heavy.set(full, nextOwner);
          }
          stack.push([full, nextOwner]);
        } else if (ent.isFile()) {
          let size = 0;
          try { size = (await fs.promises.lstat(full)).size; } catch { continue; }
          bytes += size;
          files += 1;
          if (owner) { owner.bytes += size; owner.files += 1; }
        }
      }
    } finally {
      try { await handle.close(); } catch { /* already closed by iterator */ }
    }
    if (truncated) break;
  }
  const breakdown = [...heavy.values()].filter((b) => b.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, 30);
  return { bytes, files, breakdown, truncated };
}

export function scanTargets(): ScanTarget[] {
  const out: ScanTarget[] = [];
  for (const p of listProjects()) {
    out.push({ target: path.resolve(p.rootPath), label: p.name, kind: 'project', projectId: p.id });
  }
  const claudeDir = path.join(process.env['CLAUDE_CONFIG_DIR'] ?? defaultClaudeConfigDir(), 'projects');
  if (fs.existsSync(claudeDir)) out.push({ target: claudeDir, label: 'Claude 대화 기록 (transcript)', kind: 'claude', projectId: null });
  out.push({ target: getDataDir(), label: 'AI Office 데이터 (DB·백업)', kind: 'app', projectId: null });
  return out;
}

let running: Promise<void> | null = null;
let progress: { done: number; total: number; current: string } | null = null;

export function scanState(): { running: boolean; progress: typeof progress } {
  return { running: !!running, progress };
}

export function startScan(): boolean {
  if (running) return false;
  const targets = scanTargets();
  progress = { done: 0, total: targets.length, current: '' };
  running = (async () => {
    for (const t of targets) {
      progress = { done: progress?.done ?? 0, total: targets.length, current: t.label };
      eventBus.emit('ws:broadcast', { type: 'ops.disk-scan', state: scanState() });
      const started = Date.now();
      let res: Awaited<ReturnType<typeof measureFolder>> = { bytes: 0, files: 0, breakdown: [], truncated: false };
      let error: string | null = null;
      try { res = await measureFolder(t.target); } catch (e) { error = e instanceof Error ? e.message : String(e); }
      try {
        getDb().prepare(
          `INSERT OR REPLACE INTO disk_scan (target, label, kind, project_id, bytes, files, breakdown, truncated, error, duration_ms, scanned_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        ).run(t.target, t.label, t.kind, t.projectId, res.bytes, res.files, JSON.stringify(res.breakdown), res.truncated ? 1 : 0, error, Date.now() - started);
      } catch { /* db closed */ }
      progress = { done: (progress?.done ?? 0) + 1, total: targets.length, current: t.label };
    }
  })().finally(() => {
    running = null;
    progress = null;
    eventBus.emit('ws:broadcast', { type: 'ops.disk-scan', state: scanState() });
  });
  return true;
}

export async function waitScan(): Promise<void> {
  if (running) await running;
}

export function scanResults(): ScanResult[] {
  const valid = new Set(scanTargets().map((t) => t.target));
  return getDb().prepare('SELECT * FROM disk_scan ORDER BY bytes DESC').all()
    .filter((r) => valid.has(String(r['target'])))
    .map((r) => {
      let breakdown: BreakdownItem[] = [];
      try { breakdown = JSON.parse(String(r['breakdown'])) as BreakdownItem[]; } catch { breakdown = []; }
      return {
        target: String(r['target']), label: String(r['label']), kind: String(r['kind']) as ScanTarget['kind'],
        projectId: r['project_id'] === null ? null : String(r['project_id']),
        bytes: Number(r['bytes']), files: Number(r['files']), breakdown, truncated: Number(r['truncated']) === 1,
        error: r['error'] === null ? null : String(r['error']), durationMs: Number(r['duration_ms']), scannedAt: String(r['scanned_at']),
      };
    });
}

/** How to clean a heavy folder by hand (the app never deletes). */
export function cleanupHint(name: string): string | null {
  const base = name.split('/').pop() ?? name;
  switch (base) {
    case 'node_modules': return '필요할 때 pnpm install(또는 npm install)로 다시 만들 수 있습니다';
    case 'target': return 'Maven 빌드 결과: ./mvnw clean';
    case 'build': case '.gradle': return 'Gradle 빌드 결과: ./gradlew clean (.gradle은 캐시)';
    case 'dist': case 'out': case '.next': case '.nuxt': case '.turbo': return '빌드 결과물: 다시 빌드하면 생깁니다';
    case 'logs': return '로그: 보관 기간(logback maxHistory 등)을 확인하세요';
    case 'coverage': return '테스트 커버리지 결과';
    default: return null;
  }
}

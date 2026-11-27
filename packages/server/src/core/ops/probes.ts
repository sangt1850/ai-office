/**
 * HTTP health checks (ARCHITECTURE 18). Code name "probe" so it never collides with
 * /api/health (server liveness) or core/health.ts (harness lint).
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import { eventBus } from '../../event-bus.js';
import { getProject } from '../project-service.js';
import { opsMetrics } from './metrics.js';
import { listProfiles } from './devserver.js';

export const ProbeInputSchema = z.object({
  projectId: z.string().min(1).nullable().default(null),
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().url().max(500).refine((u) => /^https?:\/\//i.test(u), 'http 또는 https 주소만 쓸 수 있습니다'),
  expectStatus: z.number().int().min(100).max(599).nullable().default(null),
  keyword: z.string().max(200).nullable().default(null),
  intervalSec: z.number().int().min(5).max(3600).default(30),
  timeoutMs: z.number().int().min(500).max(60_000).default(5000),
  slowMs: z.number().int().min(50).max(60_000).default(1500),
  enabled: z.boolean().default(true),
});
export type ProbeInput = z.infer<typeof ProbeInputSchema>;
export interface Probe extends ProbeInput { id: string; createdAt: string }

export type ProbeState = 'up' | 'slow' | 'down' | 'unknown' | 'paused';
export interface CheckResult { at: number; ok: boolean; ms: number; status: number | null; error: string | null }

interface Live {
  timer: NodeJS.Timeout | null;
  recent: CheckResult[];
  state: ProbeState;
  failStreak: number;
  busy: boolean;
}

const live = new Map<string, Live>();
const DOWN_AFTER = 2;

function fail(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

function rowToProbe(r: Record<string, unknown>): Probe {
  return {
    id: String(r['id']), projectId: r['project_id'] === null ? null : String(r['project_id']), name: String(r['name']), url: String(r['url']),
    expectStatus: r['expect_status'] === null ? null : Number(r['expect_status']), keyword: r['keyword'] === null ? null : String(r['keyword']),
    intervalSec: Number(r['interval_sec']), timeoutMs: Number(r['timeout_ms']), slowMs: Number(r['slow_ms']), enabled: Number(r['enabled']) === 1,
    createdAt: String(r['created_at']),
  };
}

export function listProbes(): Probe[] {
  return getDb().prepare('SELECT * FROM probe ORDER BY project_id, name').all().map(rowToProbe);
}

export function getProbe(id: string): Probe | null {
  const r = getDb().prepare('SELECT * FROM probe WHERE id = ?').get(id);
  return r ? rowToProbe(r) : null;
}

function checkProject(projectId: string | null): void {
  if (projectId && !getProject(projectId)) throw fail('Project not found', 404);
}

export function createProbe(input: ProbeInput): Probe {
  checkProject(input.projectId);
  const id = randomUUID();
  getDb().prepare(
    'INSERT INTO probe (id, project_id, name, url, expect_status, keyword, interval_sec, timeout_ms, slow_ms, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, input.projectId, input.name, input.url, input.expectStatus, input.keyword || null, input.intervalSec, input.timeoutMs, input.slowMs, input.enabled ? 1 : 0);
  schedule(id);
  changed();
  return getProbe(id)!;
}

export function updateProbe(id: string, input: ProbeInput): Probe {
  if (!getProbe(id)) throw fail('Probe not found', 404);
  checkProject(input.projectId);
  getDb().prepare(
    'UPDATE probe SET project_id = ?, name = ?, url = ?, expect_status = ?, keyword = ?, interval_sec = ?, timeout_ms = ?, slow_ms = ?, enabled = ? WHERE id = ?',
  ).run(input.projectId, input.name, input.url, input.expectStatus, input.keyword || null, input.intervalSec, input.timeoutMs, input.slowMs, input.enabled ? 1 : 0, id);
  const l = live.get(id);
  if (l) { l.state = 'unknown'; l.failStreak = 0; }
  opsMetrics.setExternalAlert(alertKey(id), false);
  schedule(id);
  changed();
  return getProbe(id)!;
}

export function deleteProbe(id: string): void {
  unschedule(id);
  live.delete(id);
  opsMetrics.setExternalAlert(alertKey(id), false);
  const db = getDb();
  db.prepare('DELETE FROM probe WHERE id = ?').run(id);
  db.prepare('DELETE FROM probe_result WHERE probe_id = ?').run(id);
  changed();
}

function changed(id?: string): void {
  eventBus.emit('ws:broadcast', { type: 'ops.probes', id: id ?? null });
}

const alertKey = (id: string) => `ext:probe:${id}`;

// ── checking ──

export async function runCheck(p: Pick<Probe, 'url' | 'expectStatus' | 'keyword' | 'timeoutMs'>): Promise<CheckResult> {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), p.timeoutMs);
  try {
    const res = await fetch(p.url, { signal: ctrl.signal, redirect: 'follow', headers: { 'user-agent': 'ai-office-healthcheck' } });
    const body = p.keyword ? await res.text() : (await res.arrayBuffer(), '');
    const ms = Date.now() - started;
    const statusOk = p.expectStatus ? res.status === p.expectStatus : res.status >= 200 && res.status < 400;
    if (!statusOk) return { at: started, ok: false, ms, status: res.status, error: `응답 코드 ${res.status}${p.expectStatus ? ` (기대 ${p.expectStatus})` : ''}` };
    if (p.keyword && !body.includes(p.keyword)) return { at: started, ok: false, ms, status: res.status, error: `응답에 "${p.keyword}"가 없습니다` };
    return { at: started, ok: true, ms, status: res.status, error: null };
  } catch (e) {
    const ms = Date.now() - started;
    const err = e as Error & { cause?: { code?: string } };
    const msg = err.name === 'AbortError' ? `시간 초과 (${p.timeoutMs}ms)` : err.cause?.code === 'ECONNREFUSED' ? '연결 거부 (서버가 꺼져 있음)' : err.cause?.code ?? err.message;
    return { at: started, ok: false, ms, status: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

function record(id: string, r: CheckResult): void {
  const ts = new Date(r.at).toISOString().slice(0, 16);
  try {
    getDb().prepare(
      `INSERT INTO probe_result (probe_id, ts, ok, fail, total_ms, max_ms) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(probe_id, ts) DO UPDATE SET ok = ok + excluded.ok, fail = fail + excluded.fail,
         total_ms = total_ms + excluded.total_ms, max_ms = MAX(max_ms, excluded.max_ms)`,
    ).run(id, ts, r.ok ? 1 : 0, r.ok ? 0 : 1, r.ms, r.ms);
  } catch { /* db closed */ }
}

export async function checkNow(id: string): Promise<CheckResult> {
  const p = getProbe(id);
  if (!p) throw fail('Probe not found', 404);
  const l = live.get(id) ?? { timer: null, recent: [], state: 'unknown' as ProbeState, failStreak: 0, busy: false };
  live.set(id, l);
  l.busy = true;
  const r = await runCheck(p);
  l.busy = false;
  l.recent.push(r);
  if (l.recent.length > 120) l.recent.splice(0, l.recent.length - 120);
  record(id, r);

  const prev = l.state;
  if (r.ok) {
    l.failStreak = 0;
    l.state = r.ms >= p.slowMs ? 'slow' : 'up';
  } else {
    l.failStreak += 1;
    if (l.failStreak >= DOWN_AFTER || prev === 'unknown' || prev === 'down') l.state = 'down';
  }
  if (l.state === 'down' && prev !== 'down') {
    opsMetrics.setExternalAlert(alertKey(id), true, 'danger', `헬스체크 ${p.name} 다운: ${r.error ?? ''}`);
  } else if (l.state !== 'down' && prev === 'down') {
    opsMetrics.setExternalAlert(alertKey(id), false);
  }
  if (prev !== l.state) changed(id);
  eventBus.emit('ws:broadcast', { type: 'ops.probe.result', id, state: l.state, result: r });
  return r;
}

function unschedule(id: string): void {
  const l = live.get(id);
  if (l?.timer) { clearInterval(l.timer); l.timer = null; }
}

function schedule(id: string): void {
  unschedule(id);
  const p = getProbe(id);
  if (!p) return;
  const l = live.get(id) ?? { timer: null, recent: [], state: 'unknown' as ProbeState, failStreak: 0, busy: false };
  live.set(id, l);
  if (!p.enabled) { l.state = 'paused'; opsMetrics.setExternalAlert(alertKey(id), false); return; }
  if (l.state === 'paused') l.state = 'unknown';
  void checkNow(id).catch(() => {});
  l.timer = setInterval(() => { if (!l.busy) void checkNow(id).catch(() => {}); }, p.intervalSec * 1000);
  l.timer.unref();
}

export function startProbes(): void {
  for (const p of listProbes()) schedule(p.id);
  // prune minute results older than 7 days, hourly
  const t = setInterval(() => {
    try {
      const cutoff = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 16);
      getDb().prepare('DELETE FROM probe_result WHERE ts < ?').run(cutoff);
    } catch { /* ignore */ }
  }, 3600_000);
  t.unref();
}

export function stopProbes(): void {
  for (const id of live.keys()) unschedule(id);
}

export function probeView(p: Probe) {
  const l = live.get(p.id);
  const since = new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 16);
  const agg = getDb().prepare('SELECT SUM(ok) AS ok, SUM(fail) AS fail, SUM(total_ms) AS ms FROM probe_result WHERE probe_id = ? AND ts >= ?').get(p.id, since);
  const ok = Number(agg?.['ok'] ?? 0);
  const failN = Number(agg?.['fail'] ?? 0);
  return {
    ...p,
    state: (l?.state ?? (p.enabled ? 'unknown' : 'paused')) as ProbeState,
    last: l?.recent[l.recent.length - 1] ?? null,
    recent: (l?.recent ?? []).slice(-60).map((r) => ({ at: r.at, ok: r.ok, ms: r.ms })),
    uptime24h: ok + failN > 0 ? Math.round((1000 * ok) / (ok + failN)) / 10 : null,
    avgMs24h: ok + failN > 0 ? Math.round(Number(agg?.['ms'] ?? 0) / (ok + failN)) : null,
  };
}

/** Health check drafts from run profiles: Actuator if the build file has it, otherwise "/". */
export function suggestProbes(): { projectId: string; name: string; url: string; keyword: string | null }[] {
  const existing = new Set(listProbes().map((p) => p.url));
  const out: { projectId: string; name: string; url: string; keyword: string | null }[] = [];
  for (const prof of listProfiles()) {
    if (!prof.port) continue;
    let actuator = false;
    for (const f of ['pom.xml', 'build.gradle', 'build.gradle.kts']) {
      try { if (fs.readFileSync(path.join(prof.cwd, f), 'utf-8').includes('spring-boot-starter-actuator')) actuator = true; } catch { /* missing */ }
    }
    const url = `http://127.0.0.1:${prof.port}${actuator ? '/actuator/health' : '/'}`;
    if (existing.has(url)) continue;
    out.push({ projectId: prof.projectId, name: prof.name, url, keyword: actuator ? '"UP"' : null });
  }
  return out;
}

export function summaryByProject(): Record<string, { total: number; down: number; up: number }> {
  const out: Record<string, { total: number; down: number; up: number }> = {};
  for (const p of listProbes()) {
    if (!p.projectId) continue;
    const s = live.get(p.id)?.state ?? 'unknown';
    const o = (out[p.projectId] ??= { total: 0, down: 0, up: 0 });
    o.total += 1;
    if (s === 'down') o.down += 1;
    if (s === 'up' || s === 'slow') o.up += 1;
  }
  return out;
}

// Remove a deleted project's checks
eventBus.on('ws:broadcast', (payload) => {
  const p = payload as { type?: string; id?: string };
  if (p.type !== 'project.deleted' || !p.id) return;
  try { for (const pr of listProbes()) if (pr.projectId === p.id) deleteProbe(pr.id); } catch { /* db closed */ }
});

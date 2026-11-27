/**
 * Host metrics collector (ARCHITECTURE 14, 15).
 *  - every few seconds: CPU, memory, swap, load, temperature, this app's own usage (cheap)
 *  - only while someone watches an ops screen: full process list, per-terminal usage (heavier)
 *  - alerts fire on state change only
 */
import os from 'node:os';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import { eventBus } from '../../event-bus.js';
import {
  cpuPercent, cpuTemperature, cpuTimes, hostInfo, listProcesses, loadAverage, memInfo, IS_WIN,
  type CpuTimes, type ProcInfo,
} from '../../platform/sysinfo.js';
import { listDisks, type DiskInfo } from '../../platform/disk.js';
import { terminalService } from '../terminal-service.js';
import { getProject } from '../project-service.js';

export interface Sample {
  at: number;
  cpu: number;
  mem: number;
  memUsed: number;
  memTotal: number;
  swap: number | null;
  load1: number | null;
  temp: number | null;
  app: { cpu: number; rss: number };
}

export interface ProcRow extends ProcInfo {
  cpu: number;
  owner: { kind: 'terminal' | 'app' | 'devserver'; projectId: string | null; projectName: string | null; label: string } | null;
}

export interface Alert {
  key: string;
  level: 'warn' | 'danger';
  message: string;
  since: number;
}

export const AlertRulesSchema = z.object({
  cpuPct: z.number().min(0).max(100).default(90),
  cpuMin: z.number().min(0).max(60).default(3),
  memPct: z.number().min(0).max(100).default(90),
  memMin: z.number().min(0).max(60).default(2),
  swapPct: z.number().min(0).max(100).default(50),
  tempC: z.number().min(0).max(130).default(85),
  diskFreePct: z.number().min(0).max(100).default(10),
});
export type AlertRules = z.infer<typeof AlertRulesSchema>;

const RULES_KEY = 'ops.alerts';
const RING_SECONDS = 3600;
const PROC_STALE_MS = IS_WIN ? 15_000 : 10_000;

/** Extra process owners registered by other ops modules (dev servers, P9). */
export type OwnerResolver = () => { pid: number; projectId: string | null; label: string; kind: 'devserver' }[];

function intervalMs(): number {
  const v = Number(process.env['AIOFFICE_OPS_INTERVAL_MS']);
  return Number.isFinite(v) && v >= 200 ? v : 5000;
}

class OpsMetrics {
  private timer: NodeJS.Timeout | null = null;
  private ring: Sample[] = [];
  private prevCpu: CpuTimes | null = null;
  private prevSelf: { at: number; usage: NodeJS.CpuUsage } | null = null;
  private minute: { key: string; samples: Sample[] } | null = null;
  private lastPrune = 0;

  private viewers = 0;
  private procs: { at: number; rows: ProcRow[] } | null = null;
  private prevProcCpu = new Map<number, number>();
  private prevProcAt = 0;
  private procBusy: Promise<void> | null = null;
  private procTimer: NodeJS.Timeout | null = null;

  private disks: { at: number; list: DiskInfo[] } | null = null;
  private diskBusy: Promise<DiskInfo[]> | null = null;

  private alerts = new Map<string, Alert>();
  private pending = new Map<string, number>();
  private ownerResolvers: OwnerResolver[] = [];

  start(): void {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), intervalMs());
    this.timer.unref();
    void this.refreshDisks();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.procTimer) clearInterval(this.procTimer);
    this.timer = null;
    this.procTimer = null;
  }

  addOwnerResolver(r: OwnerResolver): void {
    this.ownerResolvers.push(r);
  }

  // ── cheap sample ──

  tick(): Sample {
    const now = Date.now();
    const cur = cpuTimes();
    const cpu = this.prevCpu ? cpuPercent(this.prevCpu, cur) : 0;
    this.prevCpu = cur;

    const usage = process.cpuUsage();
    let appCpu = 0;
    if (this.prevSelf) {
      const dUs = (usage.user - this.prevSelf.usage.user) + (usage.system - this.prevSelf.usage.system);
      const dMs = now - this.prevSelf.at;
      if (dMs > 0) appCpu = Math.min(100, (dUs / 1000 / dMs / Math.max(1, os.cpus().length)) * 100);
    }
    this.prevSelf = { at: now, usage };

    const m = memInfo();
    const used = m.total - m.available;
    const swap = m.swapTotal && m.swapTotal > 0 && m.swapFree !== null ? (100 * (m.swapTotal - m.swapFree)) / m.swapTotal : null;
    const load = loadAverage();
    const sample: Sample = {
      at: now,
      cpu: round1(cpu),
      mem: round1((100 * used) / m.total),
      memUsed: used,
      memTotal: m.total,
      swap: swap === null ? null : round1(swap),
      load1: load ? Math.round(load[0] * 100) / 100 : null,
      temp: cpuTemperature(),
      app: { cpu: round1(appCpu), rss: process.memoryUsage().rss },
    };

    this.ring.push(sample);
    const max = Math.ceil((RING_SECONDS * 1000) / intervalMs());
    if (this.ring.length > max) this.ring.splice(0, this.ring.length - max);
    this.rollMinute(sample);
    this.evaluate(sample);
    eventBus.emit('ws:broadcast', { type: 'ops.metrics', sample });
    return sample;
  }

  latest(): Sample | null {
    return this.ring[this.ring.length - 1] ?? null;
  }

  history(): Sample[] {
    return this.ring.slice();
  }

  private rollMinute(s: Sample): void {
    const key = new Date(s.at).toISOString().slice(0, 16);
    if (this.minute && this.minute.key !== key) {
      const ss = this.minute.samples;
      const avg = (f: (x: Sample) => number | null) => {
        const v = ss.map(f).filter((x): x is number => x !== null);
        return v.length ? round1(v.reduce((a, b) => a + b, 0) / v.length) : null;
      };
      const maxTemp = ss.map((x) => x.temp).filter((x): x is number => x !== null);
      try {
        getDb().prepare('INSERT OR REPLACE INTO metric_minute (ts, cpu, mem, swap, load1, temp) VALUES (?, ?, ?, ?, ?, ?)')
          .run(this.minute.key, avg((x) => x.cpu) ?? 0, avg((x) => x.mem) ?? 0, avg((x) => x.swap), avg((x) => x.load1), maxTemp.length ? Math.max(...maxTemp) : null);
      } catch { /* db closed during shutdown */ }
      this.minute = null;
      if (s.at - this.lastPrune > 3600_000) {
        this.lastPrune = s.at;
        try {
          const cutoff = new Date(s.at - 7 * 86400_000).toISOString().slice(0, 16);
          getDb().prepare('DELETE FROM metric_minute WHERE ts < ?').run(cutoff);
        } catch { /* ignore */ }
      }
    }
    if (!this.minute) this.minute = { key, samples: [] };
    this.minute.samples.push(s);
  }

  /** Minute history for the last N hours (downsampled to at most ~360 points). */
  minuteHistory(hours: number): { ts: string; cpu: number; mem: number; swap: number | null; load1: number | null; temp: number | null }[] {
    const since = new Date(Date.now() - hours * 3600_000).toISOString().slice(0, 16);
    const rows = getDb().prepare('SELECT ts, cpu, mem, swap, load1, temp FROM metric_minute WHERE ts >= ? ORDER BY ts').all(since)
      .map((r) => ({
        ts: String(r['ts']), cpu: Number(r['cpu']), mem: Number(r['mem']),
        swap: r['swap'] === null ? null : Number(r['swap']),
        load1: r['load1'] === null ? null : Number(r['load1']),
        temp: r['temp'] === null ? null : Number(r['temp']),
      }));
    const step = Math.max(1, Math.ceil(rows.length / 360));
    if (step === 1) return rows;
    const out: typeof rows = [];
    for (let i = 0; i < rows.length; i += step) {
      const chunk = rows.slice(i, i + step);
      const mean = (f: (x: (typeof rows)[number]) => number | null) => {
        const v = chunk.map(f).filter((x): x is number => x !== null);
        return v.length ? round1(v.reduce((a, b) => a + b, 0) / v.length) : null;
      };
      out.push({ ts: chunk[0]!.ts, cpu: mean((x) => x.cpu) ?? 0, mem: mean((x) => x.mem) ?? 0, swap: mean((x) => x.swap), load1: mean((x) => x.load1), temp: Math.max(...chunk.map((x) => x.temp ?? -1)) >= 0 ? Math.max(...chunk.map((x) => x.temp ?? -1)) : null });
    }
    return out;
  }

  // ── alerts ──

  rules(): AlertRules {
    const row = getDb().prepare('SELECT value FROM app_setting WHERE key = ?').get(RULES_KEY);
    try {
      const parsed = AlertRulesSchema.safeParse(row ? JSON.parse(String(row['value'])) : {});
      return parsed.success ? parsed.data : AlertRulesSchema.parse({});
    } catch {
      return AlertRulesSchema.parse({});
    }
  }

  saveRules(patch: Partial<AlertRules>): AlertRules {
    const next = AlertRulesSchema.parse({ ...this.rules(), ...patch });
    getDb().prepare(
      `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(RULES_KEY, JSON.stringify(next));
    // Re-evaluate from scratch with the new thresholds
    this.pending.clear();
    for (const key of [...this.alerts.keys()]) if (!key.startsWith('ext:')) this.setAlert(key, false);
    return next;
  }

  activeAlerts(): Alert[] {
    return [...this.alerts.values()].sort((a, b) => a.since - b.since);
  }

  private evaluate(s: Sample): void {
    let r: AlertRules;
    try { r = this.rules(); } catch { return; }
    this.check('cpu', s.at, s.cpu >= r.cpuPct, s.cpu < r.cpuPct - 5, r.cpuMin * 60_000, 'danger', `CPU ${s.cpu}% (${r.cpuPct}% 이상 ${r.cpuMin}분)`);
    this.check('mem', s.at, s.mem >= r.memPct, s.mem < r.memPct - 5, r.memMin * 60_000, 'danger', `메모리 ${s.mem}% (${r.memPct}% 이상 ${r.memMin}분)`);
    if (s.swap !== null) this.check('swap', s.at, s.swap >= r.swapPct, s.swap < r.swapPct - 5, 120_000, 'warn', `스왑 ${s.swap}% 사용 (메모리 부족 신호)`);
    if (s.temp !== null) this.check('temp', s.at, s.temp >= r.tempC, s.temp < r.tempC - 5, 60_000, 'danger', `CPU 온도 ${s.temp}℃ (${r.tempC}℃ 이상)`);
    if (this.disks) {
      const seen = new Set<string>();
      for (const d of this.disks.list) {
        const freePct = (100 * d.free) / d.total;
        const key = `disk:${d.mount}`;
        seen.add(key);
        this.check(key, s.at, freePct < r.diskFreePct, freePct >= r.diskFreePct + 2, 0, 'warn', `디스크 ${d.mount} 여유 ${round1(freePct)}% (${r.diskFreePct}% 미만)`);
      }
      for (const key of [...this.alerts.keys()]) if (key.startsWith('disk:') && !seen.has(key)) this.setAlert(key, false);
    }
  }

  private check(key: string, now: number, over: boolean, clear: boolean, holdMs: number, level: Alert['level'], message: string): void {
    const active = this.alerts.get(key);
    if (over) {
      const since = this.pending.get(key) ?? now;
      this.pending.set(key, since);
      if (!active && now - since >= holdMs) this.setAlert(key, true, { key, level, message, since });
      else if (active) active.message = message;
    } else {
      this.pending.delete(key);
      if (active && clear) this.setAlert(key, false);
    }
  }

  /** Alerts owned by other ops modules (health checks, new errors). Same events, same list. */
  setExternalAlert(key: string, on: boolean, level: Alert['level'] = 'warn', message = ''): void {
    const cur = this.alerts.get(key);
    if (on && !cur) this.setAlert(key, true, { key, level, message, since: Date.now() });
    else if (on && cur) cur.message = message;
    else if (!on && cur) this.setAlert(key, false);
  }

  private setAlert(key: string, on: boolean, alert?: Alert): void {
    if (on && alert) {
      this.alerts.set(key, alert);
      eventBus.emit('ws:broadcast', { type: 'ops.alert', active: true, alert });
    } else {
      const prev = this.alerts.get(key);
      if (!prev) return;
      this.alerts.delete(key);
      eventBus.emit('ws:broadcast', { type: 'ops.alert', active: false, alert: prev });
    }
  }

  // ── disks ──

  async refreshDisks(force = false): Promise<DiskInfo[]> {
    if (!force && this.disks && Date.now() - this.disks.at < 60_000) return this.disks.list;
    if (this.diskBusy) return this.diskBusy;
    this.diskBusy = listDisks().then((list) => {
      this.disks = { at: Date.now(), list };
      return list;
    }).finally(() => { this.diskBusy = null; });
    return this.diskBusy;
  }

  diskList(): DiskInfo[] {
    if (!this.disks || Date.now() - this.disks.at > 60_000) void this.refreshDisks();
    return this.disks?.list ?? [];
  }

  // ── processes (heavy, on demand) ──

  watch(on: boolean): void {
    this.viewers = Math.max(0, this.viewers + (on ? 1 : -1));
    if (this.viewers > 0 && !this.procTimer) {
      void this.refreshProcesses(true);
      this.procTimer = setInterval(() => { void this.refreshProcesses(true); }, PROC_STALE_MS);
      this.procTimer.unref();
    } else if (this.viewers === 0 && this.procTimer) {
      clearInterval(this.procTimer);
      this.procTimer = null;
    }
  }

  watching(): number {
    return this.viewers;
  }

  async refreshProcesses(broadcast = false): Promise<{ at: number; rows: ProcRow[] } | null> {
    if (this.procBusy) { await this.procBusy; return this.procs; }
    this.procBusy = (async () => {
      const list = await listProcesses();
      const now = Date.now();
      const elapsed = this.prevProcAt ? now - this.prevProcAt : 0;
      const ncpu = Math.max(1, os.cpus().length);
      const next = new Map<number, number>();
      const owners = this.owners(list);
      const rows: ProcRow[] = list.map((p) => {
        next.set(p.pid, p.cpuMs);
        const prev = this.prevProcCpu.get(p.pid);
        const cpu = elapsed > 0 && prev !== undefined ? Math.max(0, Math.min(100, ((p.cpuMs - prev) / elapsed / ncpu) * 100)) : 0;
        return { ...p, cpu: round1(cpu), owner: owners.get(p.pid) ?? null };
      });
      this.prevProcCpu = next;
      this.prevProcAt = now;
      this.procs = { at: now, rows };
      if (broadcast) eventBus.emit('ws:broadcast', { type: 'ops.processes', at: now });
    })().finally(() => { this.procBusy = null; });
    await this.procBusy;
    return this.procs;
  }

  async processes(): Promise<{ at: number; rows: ProcRow[]; warm: boolean } | null> {
    if (!this.procs || Date.now() - this.procs.at > PROC_STALE_MS) await this.refreshProcesses();
    // The first snapshot has no CPU deltas yet
    return this.procs ? { ...this.procs, warm: this.prevProcAt > 0 && this.procs.rows.some((r) => r.cpu > 0) } : null;
  }

  cachedProcesses(): { at: number; rows: ProcRow[] } | null {
    return this.procs;
  }

  /** pid → who started it (terminal tree, this app, dev servers). */
  private owners(list: ProcInfo[]): Map<number, NonNullable<ProcRow['owner']>> {
    const children = childrenMap(list);
    const out = new Map<number, NonNullable<ProcRow['owner']>>();
    const names = new Map<string, string | null>();
    const projectName = (id: string | null) => {
      if (!id) return null;
      if (!names.has(id)) names.set(id, getProject(id)?.name ?? null);
      return names.get(id) ?? null;
    };
    for (const r of this.ownerResolvers) {
      for (const o of r()) {
        for (const pid of subtree(o.pid, children)) out.set(pid, { kind: o.kind, projectId: o.projectId, projectName: projectName(o.projectId), label: o.label });
      }
    }
    for (const t of terminalService.liveProcesses()) {
      if (t.pid <= 0) continue;
      for (const pid of subtree(t.pid, children)) out.set(pid, { kind: 'terminal', projectId: t.projectId, projectName: projectName(t.projectId), label: t.label });
    }
    if (!out.has(process.pid)) out.set(process.pid, { kind: 'app', projectId: null, projectName: null, label: 'AI Office 서버' });
    return out;
  }

  host() {
    return hostInfo();
  }
}

export function childrenMap(list: { pid: number; ppid: number }[]): Map<number, number[]> {
  const m = new Map<number, number[]>();
  for (const p of list) {
    if (p.pid === p.ppid) continue;
    const arr = m.get(p.ppid) ?? [];
    arr.push(p.pid);
    m.set(p.ppid, arr);
  }
  return m;
}

export function subtree(root: number, children: Map<number, number[]>): number[] {
  const out: number[] = [];
  const stack = [root];
  const seen = new Set<number>();
  while (stack.length) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    out.push(pid);
    for (const c of children.get(pid) ?? []) stack.push(c);
  }
  return out;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export const opsMetrics = new OpsMetrics();

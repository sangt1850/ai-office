import { useEffect, useState } from 'react';
import { onWsMessage, onWsOpen, wsSend } from './ws';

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

export interface ProcOwner { kind: 'terminal' | 'app' | 'devserver'; projectId: string | null; projectName: string | null; label: string }
export interface ProcRow { pid: number; ppid: number; name: string; cmd: string; cpuMs: number; rss: number; cpu: number; owner: ProcOwner | null }
export interface OpsAlert { key: string; level: 'warn' | 'danger'; message: string; since: number }
export interface DiskInfo { mount: string; device: string; fsType: string; total: number; free: number; used: number }
export interface AlertRules { cpuPct: number; cpuMin: number; memPct: number; memMin: number; swapPct: number; tempC: number; diskFreePct: number }

export interface ProjectOpsRow {
  id: string;
  name: string;
  rootPath: string;
  terminals: number;
  devservers: { total: number; running: number; crashed: number };
  probes: { total: number; down: number; up: number };
  issues: { open: number; new24h: number; regressed: number };
  git: { repos: number; dirty: number; ahead: number; behind: number; branch: string | null } | null;
  usage: { cpu: number; rss: number; processes: number } | null;
}

export interface Overview {
  host: { hostname: string; platform: string; release: string; arch: string; cpuModel: string; cpuCount: number; totalMem: number };
  uptimeSec: number;
  latest: Sample | null;
  history: Sample[];
  alerts: OpsAlert[];
  disks: DiskInfo[];
  projects: ProjectOpsRow[];
  top: ProcRow[] | null;
  topMem: ProcRow[] | null;
  processesAt: number | null;
  rules: AlertRules;
}

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}일 ${h}시간`;
  if (h > 0) return `${h}시간 ${m}분`;
  return `${m}분`;
}

/** Colour for a 0-100 load value. */
export function levelClass(pct: number | null, warn = 70, danger = 90): string {
  if (pct === null) return 'text-zinc-500';
  if (pct >= danger) return 'text-red-400';
  if (pct >= warn) return 'text-amber-300';
  return 'text-emerald-400';
}

export function barClass(pct: number, warn = 70, danger = 90): string {
  if (pct >= danger) return 'bg-red-500';
  if (pct >= warn) return 'bg-amber-400';
  return 'bg-emerald-500';
}

/** Tell the server an ops screen is open so it collects the heavier process data. */
export function useOpsWatch(): void {
  useEffect(() => {
    wsSend({ type: 'ops.watch', on: true });
    const off = onWsOpen(() => wsSend({ type: 'ops.watch', on: true }));
    return () => {
      off();
      wsSend({ type: 'ops.watch', on: false });
    };
  }, []);
}

/** Latest host sample pushed every few seconds. */
export function useLiveSample(): Sample | null {
  const [s, setS] = useState<Sample | null>(null);
  useEffect(() => onWsMessage((m) => { if (m.type === 'ops.metrics') setS(m['sample'] as Sample); }), []);
  return s;
}

export function ownerText(o: ProcOwner | null): string {
  if (!o) return '';
  if (o.kind === 'app') return o.label;
  const kind = o.kind === 'terminal' ? '터미널' : '개발 서버';
  return `${o.projectName ?? '프로젝트'} · ${kind} ${o.label}`;
}

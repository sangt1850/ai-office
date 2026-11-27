/**
 * Host metrics and process lists (ARCHITECTURE 15). All OS differences live here.
 * Linux reads /proc and /sys; Windows uses the os module and one PowerShell CIM query.
 * Parsers are exported for fixture tests.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { z } from 'zod';

export const IS_WIN = process.platform === 'win32';
export const IS_LINUX = process.platform === 'linux';

// ── CPU ───────────────────────────────────────────────────

export interface CpuTimes { idle: number; total: number }

export function cpuTimes(): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

/** Busy share (0-100) between two cumulative samples. */
export function cpuPercent(prev: CpuTimes, next: CpuTimes): number {
  const dt = next.total - prev.total;
  if (dt <= 0) return 0;
  return clamp(100 * (1 - (next.idle - prev.idle) / dt));
}

function clamp(v: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, v));
}

// ── Memory ────────────────────────────────────────────────

export interface MemInfo { total: number; available: number; swapTotal: number | null; swapFree: number | null }

export function parseMeminfo(text: string): MemInfo | null {
  const kb = (key: string): number | null => {
    const m = new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, 'm').exec(text);
    return m ? Number(m[1]) * 1024 : null;
  };
  const total = kb('MemTotal');
  if (total === null) return null;
  const available = kb('MemAvailable') ?? ((kb('MemFree') ?? 0) + (kb('Cached') ?? 0) + (kb('Buffers') ?? 0));
  return { total, available, swapTotal: kb('SwapTotal'), swapFree: kb('SwapFree') };
}

export function memInfo(): MemInfo {
  if (IS_LINUX) {
    try {
      const parsed = parseMeminfo(fs.readFileSync('/proc/meminfo', 'utf-8'));
      if (parsed) return parsed;
    } catch { /* fall through */ }
  }
  return { total: os.totalmem(), available: os.freemem(), swapTotal: null, swapFree: null };
}

/** 1-minute load average; null where the OS has none (Windows always reports 0). */
export function loadAverage(): [number, number, number] | null {
  if (IS_WIN) return null;
  const l = os.loadavg();
  return [l[0] ?? 0, l[1] ?? 0, l[2] ?? 0];
}

// ── Temperature ───────────────────────────────────────────

const PREFERRED_ZONE = /x86_pkg|coretemp|k10temp|zenpower|cpu|soc|package|tctl/i;

/** Pick a CPU temperature from (type, milli-°C) pairs. Prefers CPU-like sensors. */
export function pickTemperature(zones: { type: string; milli: number }[]): number | null {
  const valid = zones.filter((z) => Number.isFinite(z.milli) && z.milli > 0 && z.milli < 150_000);
  if (valid.length === 0) return null;
  const preferred = valid.filter((z) => PREFERRED_ZONE.test(z.type));
  const pool = preferred.length > 0 ? preferred : valid;
  return Math.round(Math.max(...pool.map((z) => z.milli)) / 100) / 10;
}

function readNum(file: string): number {
  try { return Number(fs.readFileSync(file, 'utf-8').trim()); } catch { return NaN; }
}

function readText(file: string): string {
  try { return fs.readFileSync(file, 'utf-8').trim(); } catch { return ''; }
}

export function cpuTemperature(): number | null {
  if (!IS_LINUX) return null;
  const zones: { type: string; milli: number }[] = [];
  try {
    const base = '/sys/class/thermal';
    for (const d of fs.readdirSync(base)) {
      if (!d.startsWith('thermal_zone')) continue;
      zones.push({ type: readText(path.join(base, d, 'type')), milli: readNum(path.join(base, d, 'temp')) });
    }
  } catch { /* no thermal class */ }
  try {
    const base = '/sys/class/hwmon';
    for (const d of fs.readdirSync(base)) {
      const name = readText(path.join(base, d, 'name'));
      for (const f of fs.readdirSync(path.join(base, d))) {
        if (/^temp\d+_input$/.test(f)) zones.push({ type: name, milli: readNum(path.join(base, d, f)) });
      }
    }
  } catch { /* no hwmon */ }
  return pickTemperature(zones);
}

// ── Static host info ──────────────────────────────────────

export function hostInfo() {
  const cpus = os.cpus();
  return {
    hostname: os.hostname(),
    platform: process.platform,
    release: os.release(),
    arch: os.arch(),
    cpuModel: cpus[0]?.model?.trim() ?? '',
    cpuCount: cpus.length,
    totalMem: os.totalmem(),
  };
}

// ── Processes ─────────────────────────────────────────────

export interface ProcInfo {
  pid: number;
  ppid: number;
  name: string;
  /** Command line, truncated. */
  cmd: string;
  /** Cumulative CPU time in ms (user + system). */
  cpuMs: number;
  /** Resident memory in bytes. */
  rss: number;
}

const CMD_MAX = 400;

let _linuxConsts: { clkTck: number; pageSize: number } | null = null;
function linuxConsts(): { clkTck: number; pageSize: number } {
  if (_linuxConsts) return _linuxConsts;
  const get = (name: string, fallback: number) => {
    try {
      const v = Number(execFileSync('getconf', [name], { encoding: 'utf-8', timeout: 2000 }).trim());
      return Number.isFinite(v) && v > 0 ? v : fallback;
    } catch { return fallback; }
  };
  _linuxConsts = { clkTck: get('CLK_TCK', 100), pageSize: get('PAGESIZE', 4096) };
  return _linuxConsts;
}

/** Parse /proc/[pid]/stat. The command name may contain spaces and parentheses. */
export function parseProcStat(text: string, consts = { clkTck: 100, pageSize: 4096 }): Omit<ProcInfo, 'cmd'> | null {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const pid = Number(text.slice(0, open).trim());
  const name = text.slice(open + 1, close);
  const f = text.slice(close + 2).split(' ');
  // f[0]=state(3) f[1]=ppid(4) f[11]=utime(14) f[12]=stime(15) f[21]=rss(24)
  const ppid = Number(f[1]);
  const utime = Number(f[11]);
  const stime = Number(f[12]);
  const rssPages = Number(f[21]);
  if (!Number.isFinite(pid) || !Number.isFinite(ppid)) return null;
  return {
    pid, ppid, name,
    cpuMs: ((utime + stime) * 1000) / consts.clkTck,
    rss: Math.max(0, rssPages) * consts.pageSize,
  };
}

function linuxProcesses(): ProcInfo[] {
  const consts = linuxConsts();
  const out: ProcInfo[] = [];
  let entries: string[] = [];
  try { entries = fs.readdirSync('/proc'); } catch { return out; }
  for (const d of entries) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const st = parseProcStat(fs.readFileSync(`/proc/${d}/stat`, 'utf-8'), consts);
      if (!st) continue;
      let cmd = '';
      try { cmd = fs.readFileSync(`/proc/${d}/cmdline`, 'utf-8').replace(/\0+$/, '').replace(/\0/g, ' '); } catch { /* gone */ }
      out.push({ ...st, cmd: (cmd || `[${st.name}]`).slice(0, CMD_MAX) });
    } catch { /* process exited while reading */ }
  }
  return out;
}

const WinProcSchema = z.object({
  ProcessId: z.number(),
  ParentProcessId: z.number().nullable().optional(),
  Name: z.string().nullable().optional(),
  CommandLine: z.string().nullable().optional(),
  KernelModeTime: z.union([z.number(), z.string()]).nullable().optional(),
  UserModeTime: z.union([z.number(), z.string()]).nullable().optional(),
  WorkingSetSize: z.union([z.number(), z.string()]).nullable().optional(),
});

/** Parse `Get-CimInstance Win32_Process | ConvertTo-Json`. Times are in 100 ns units. */
export function parseWinProcessJson(text: string): ProcInfo[] {
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^﻿/, '')); } catch { return []; }
  const arr = Array.isArray(raw) ? raw : [raw];
  const out: ProcInfo[] = [];
  for (const item of arr) {
    const p = WinProcSchema.safeParse(item);
    if (!p.success) continue;
    const d = p.data;
    const num = (v: number | string | null | undefined) => (v === null || v === undefined ? 0 : Number(v) || 0);
    out.push({
      pid: d.ProcessId,
      ppid: d.ParentProcessId ?? 0,
      name: d.Name ?? '',
      cmd: (d.CommandLine ?? d.Name ?? '').slice(0, CMD_MAX),
      cpuMs: (num(d.KernelModeTime) + num(d.UserModeTime)) / 10_000,
      rss: num(d.WorkingSetSize),
    });
  }
  return out;
}

const WIN_PS = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,KernelModeTime,UserModeTime,WorkingSetSize | ConvertTo-Json -Compress';

export function runPowerShell(script: string, timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf-8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (err, stdout) => { if (err) reject(err); else resolve(stdout); });
  });
}

/** Every process with cumulative CPU time and memory. */
export async function listProcesses(): Promise<ProcInfo[]> {
  if (IS_WIN) {
    try { return parseWinProcessJson(await runPowerShell(WIN_PS)); } catch { return []; }
  }
  if (IS_LINUX) return linuxProcesses();
  // macOS: ps (no per-process cumulative time parsing beyond TIME column)
  return new Promise((resolve) => {
    execFile('ps', ['-axo', 'pid=,ppid=,rss=,time=,comm='], { encoding: 'utf-8', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) { resolve([]); return; }
      resolve(parsePsOutput(stdout));
    });
  });
}

/** macOS `ps -axo pid=,ppid=,rss=,time=,comm=` (rss in KB, time [[dd-]hh:]mm:ss.cc). */
export function parsePsOutput(text: string): ProcInfo[] {
  const out: ProcInfo[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const parts = m[4]!.replace('-', ':').split(':').map(Number);
    let sec = 0;
    for (const p of parts) sec = sec * 60 + (Number.isFinite(p) ? p : 0);
    const cmd = m[5]!.trim();
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]) * 1024, cpuMs: sec * 1000, name: path.basename(cmd), cmd: cmd.slice(0, CMD_MAX) });
  }
  return out;
}

/** Working directory of a process (Linux only; used to guess which project owns it). */
export function processCwd(pid: number): string | null {
  if (!IS_LINUX) return null;
  try { return fs.readlinkSync(`/proc/${pid}/cwd`); } catch { return null; }
}

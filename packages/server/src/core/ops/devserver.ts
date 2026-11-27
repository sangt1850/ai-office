/**
 * Dev server run profiles (ARCHITECTURE 16): start/stop project servers from the app,
 * keep recent output, detect when the port is listening. Started only by the user.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDb } from '../../db/index.js';
import { eventBus } from '../../event-bus.js';
import { getProject, listProjects } from '../project-service.js';
import { spawnProcess, stopProcess, decodeLine, wrapperCommand, isAlive } from '../../platform/process.js';
import { listListening, type ListenPort } from '../../platform/ports.js';
import { opsMetrics } from './metrics.js';

export const ProfileInputSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  cwd: z.string().trim().min(1).max(1000),
  command: z.string().trim().min(1).max(2000),
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(4000)).default({}),
  port: z.number().int().min(1).max(65535).nullable().default(null),
  probeUrl: z.string().url().max(500).nullable().default(null),
});
export type ProfileInput = z.infer<typeof ProfileInputSchema>;

export interface Profile extends ProfileInput { id: string; createdAt: string; updatedAt: string }

export type RunState = 'stopped' | 'starting' | 'running' | 'exited' | 'crashed';

interface Runtime {
  pid: number;
  state: RunState;
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
  lines: { seq: number; at: number; stream: 'out' | 'err'; text: string }[];
  seq: number;
  stopping: boolean;
  portTimer: NodeJS.Timeout | null;
}

const MAX_LINES = 5000;
const STARTUP_LIMIT_MS = 5 * 60_000;
const runtimes = new Map<string, Runtime>();

function err(message: string, status: number, data?: Record<string, unknown>): Error {
  return Object.assign(new Error(message), { status, data });
}

function rowToProfile(r: Record<string, unknown>): Profile {
  let env: Record<string, string> = {};
  try { env = JSON.parse(String(r['env'])) as Record<string, string>; } catch { env = {}; }
  return {
    id: String(r['id']), projectId: String(r['project_id']), name: String(r['name']), cwd: String(r['cwd']),
    command: String(r['command']), env, port: r['port'] === null ? null : Number(r['port']),
    probeUrl: r['probe_url'] === null ? null : String(r['probe_url']),
    createdAt: String(r['created_at']), updatedAt: String(r['updated_at']),
  };
}

export function listProfiles(projectId?: string): Profile[] {
  const db = getDb();
  const rows = projectId
    ? db.prepare('SELECT * FROM run_profile WHERE project_id = ? ORDER BY name').all(projectId)
    : db.prepare('SELECT * FROM run_profile ORDER BY project_id, name').all();
  return rows.map(rowToProfile);
}

export function getProfile(id: string): Profile | null {
  const r = getDb().prepare('SELECT * FROM run_profile WHERE id = ?').get(id);
  return r ? rowToProfile(r) : null;
}

function validateCwd(input: ProfileInput): string {
  const project = getProject(input.projectId);
  if (!project) throw err('Project not found', 404);
  const cwd = path.resolve(path.isAbsolute(input.cwd) ? input.cwd : path.join(project.rootPath, input.cwd));
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw err(`폴더가 없습니다: ${cwd}`, 400);
  return cwd;
}

export function createProfile(input: ProfileInput): Profile {
  const cwd = validateCwd(input);
  const id = randomUUID();
  getDb().prepare(
    'INSERT INTO run_profile (id, project_id, name, cwd, command, env, port, probe_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, input.projectId, input.name, cwd, input.command, JSON.stringify(input.env), input.port, input.probeUrl);
  changed();
  return getProfile(id)!;
}

export function updateProfile(id: string, input: ProfileInput): Profile {
  if (!getProfile(id)) throw err('Profile not found', 404);
  const cwd = validateCwd(input);
  getDb().prepare(
    `UPDATE run_profile SET project_id = ?, name = ?, cwd = ?, command = ?, env = ?, port = ?, probe_url = ?, updated_at = datetime('now') WHERE id = ?`,
  ).run(input.projectId, input.name, cwd, input.command, JSON.stringify(input.env), input.port, input.probeUrl, id);
  changed();
  return getProfile(id)!;
}

export async function deleteProfile(id: string): Promise<void> {
  if (!getProfile(id)) throw err('Profile not found', 404);
  await stop(id);
  getDb().prepare('DELETE FROM run_profile WHERE id = ?').run(id);
  runtimes.delete(id);
  changed();
}

export function deleteProjectProfiles(projectId: string): void {
  for (const p of listProfiles(projectId)) {
    void stop(p.id);
    runtimes.delete(p.id);
  }
  getDb().prepare('DELETE FROM run_profile WHERE project_id = ?').run(projectId);
}

function changed(id?: string): void {
  eventBus.emit('ws:broadcast', { type: 'ops.devservers', id: id ?? null });
}

// ── runtime ──

export function status(id: string): { state: RunState; pid: number | null; startedAt: number | null; endedAt: number | null; exitCode: number | null } {
  const rt = runtimes.get(id);
  if (!rt) return { state: 'stopped', pid: null, startedAt: null, endedAt: null, exitCode: null };
  return { state: rt.state, pid: rt.state === 'starting' || rt.state === 'running' ? rt.pid : null, startedAt: rt.startedAt, endedAt: rt.endedAt, exitCode: rt.exitCode };
}

function pushLine(id: string, rt: Runtime, stream: 'out' | 'err', text: string): void {
  // Strip ANSI colour / cursor codes
  const clean = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r$/, '');
  rt.seq += 1;
  rt.lines.push({ seq: rt.seq, at: Date.now(), stream, text: clean });
  if (rt.lines.length > MAX_LINES) rt.lines.splice(0, rt.lines.length - MAX_LINES);
  const p = getProfile(id);
  eventBus.emit('devserver:line', { profileId: id, projectId: p?.projectId ?? null, stream, text: clean });
}

function lineSplitter(onLine: (buf: Buffer) => void): { push: (chunk: Buffer) => void; flush: () => void } {
  let rest = Buffer.alloc(0);
  return {
    push(chunk) {
      let buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      let i: number;
      while ((i = buf.indexOf(10)) >= 0) {
        onLine(buf.subarray(0, i));
        buf = buf.subarray(i + 1);
      }
      // Avoid unbounded growth on output without newlines
      if (buf.length > 64 * 1024) { onLine(buf); buf = Buffer.alloc(0); }
      rest = Buffer.from(buf);
    },
    flush() { if (rest.length) onLine(rest); rest = Buffer.alloc(0); },
  };
}

export async function portOwner(port: number): Promise<ListenPort | null> {
  const list = await listListening();
  return list.find((p) => p.port === port) ?? null;
}

/** Start a profile. Refuses when its port is already taken (returns the owner so the UI can offer to stop it). */
export async function start(id: string): Promise<ReturnType<typeof status>> {
  const p = getProfile(id);
  if (!p) throw err('Profile not found', 404);
  const cur = runtimes.get(id);
  if (cur && (cur.state === 'starting' || cur.state === 'running')) throw err('이미 실행 중입니다', 409);
  if (!fs.existsSync(p.cwd)) throw err(`폴더가 없습니다: ${p.cwd}`, 400);
  if (p.port) {
    const owner = await portOwner(p.port);
    if (owner) {
      const procs = (await opsMetrics.processes())?.rows ?? [];
      const proc = procs.find((r) => r.pid === owner.pid);
      throw err(`포트 ${p.port}을(를) 이미 다른 프로세스가 쓰고 있습니다`, 409, {
        conflict: { port: p.port, pid: owner.pid, name: proc?.name ?? null, cmd: proc?.cmd ?? null, owner: proc?.owner ?? null },
      });
    }
  }

  const { child, pid } = spawnProcess(p.command, { cwd: p.cwd, env: p.env });
  const rt: Runtime = {
    pid, state: 'starting', startedAt: Date.now(), endedAt: null, exitCode: null,
    lines: cur?.lines ?? [], seq: cur?.seq ?? 0, stopping: false, portTimer: null,
  };
  runtimes.set(id, rt);
  pushLine(id, rt, 'out', `▶ ${p.command}  (${p.cwd})`);

  const out = lineSplitter((b) => pushLine(id, rt, 'out', decodeLine(b)));
  const errS = lineSplitter((b) => pushLine(id, rt, 'err', decodeLine(b)));
  child.stdout?.on('data', (c: Buffer) => out.push(c));
  child.stderr?.on('data', (c: Buffer) => errS.push(c));
  child.on('error', (e) => { pushLine(id, rt, 'err', `실행 실패: ${e.message}`); });
  child.on('exit', (code, signal) => {
    out.flush(); errS.flush();
    if (rt.portTimer) clearInterval(rt.portTimer);
    rt.endedAt = Date.now();
    rt.exitCode = code;
    rt.state = rt.stopping ? 'stopped' : (code === 0 ? 'exited' : 'crashed');
    pushLine(id, rt, 'out', `■ 종료 (코드 ${code ?? '-'}${signal ? `, ${signal}` : ''})`);
    changed(id);
  });

  if (p.port) {
    const deadline = Date.now() + STARTUP_LIMIT_MS;
    rt.portTimer = setInterval(() => {
      if (rt.state !== 'starting') { if (rt.portTimer) clearInterval(rt.portTimer); return; }
      void portOwner(p.port!).then((o) => {
        if (o && rt.state === 'starting') { rt.state = 'running'; changed(id); }
      }).catch(() => {});
      if (Date.now() > deadline && rt.portTimer) clearInterval(rt.portTimer);
    }, 1500);
    rt.portTimer.unref();
  } else {
    rt.state = 'running';
  }
  changed(id);
  return status(id);
}

export async function stop(id: string): Promise<ReturnType<typeof status>> {
  const rt = runtimes.get(id);
  if (!rt || (rt.state !== 'starting' && rt.state !== 'running')) return status(id);
  rt.stopping = true;
  await stopProcess(rt.pid);
  // Wait briefly for the exit event so the UI sees "stopped"
  const until = Date.now() + 8000;
  while (Date.now() < until && (rt.state === 'starting' || rt.state === 'running')) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (rt.state === 'starting' || rt.state === 'running') {
    if (!isAlive(rt.pid)) { rt.state = 'stopped'; rt.endedAt = Date.now(); changed(id); }
  }
  return status(id);
}

export async function restart(id: string): Promise<ReturnType<typeof status>> {
  await stop(id);
  return start(id);
}

export function output(id: string, after = 0): { seq: number; lines: Runtime['lines'] } {
  const rt = runtimes.get(id);
  if (!rt) return { seq: 0, lines: [] };
  return { seq: rt.seq, lines: rt.lines.filter((l) => l.seq > after).slice(-2000) };
}

export function clearOutput(id: string): void {
  const rt = runtimes.get(id);
  if (rt) rt.lines = [];
}

/** Stop everything the app started (on shutdown). */
export function stopAll(): void {
  for (const [, rt] of runtimes) {
    if (rt.state === 'starting' || rt.state === 'running') {
      rt.stopping = true;
      void stopProcess(rt.pid);
    }
  }
}

export function runningPids(): { pid: number; projectId: string | null; label: string; kind: 'devserver' }[] {
  const out: { pid: number; projectId: string | null; label: string; kind: 'devserver' }[] = [];
  for (const [id, rt] of runtimes) {
    if (rt.state !== 'starting' && rt.state !== 'running') continue;
    const p = getProfile(id);
    out.push({ pid: rt.pid, projectId: p?.projectId ?? null, label: p?.name ?? '개발 서버', kind: 'devserver' });
  }
  return out;
}

opsMetrics.addOwnerResolver(runningPids);

// ── suggestions ──

export interface Suggestion { name: string; cwd: string; command: string; port: number | null; stack: string }

function readJson(file: string): Record<string, unknown> | null {
  try { return JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>; } catch { return null; }
}

function packageManager(dir: string, root: string): string {
  let d = dir;
  for (;;) {
    if (fs.existsSync(path.join(d, 'pnpm-lock.yaml'))) return 'pnpm';
    if (fs.existsSync(path.join(d, 'yarn.lock'))) return 'yarn';
    if (fs.existsSync(path.join(d, 'bun.lockb'))) return 'bun';
    if (fs.existsSync(path.join(d, 'package-lock.json'))) return 'npm';
    if (path.resolve(d) === path.resolve(root)) return 'npm';
    const parent = path.dirname(d);
    if (parent === d) return 'npm';
    d = parent;
  }
}

/** server.port from Spring config (application-local first, then application). */
export function springPort(dir: string): { port: number | null; profile: string | null } {
  const res = path.join(dir, 'src', 'main', 'resources');
  const tryFile = (f: string): number | null => {
    try {
      const text = fs.readFileSync(path.join(res, f), 'utf-8');
      const prop = /^server\.port\s*[=:]\s*\$?\{?[^}\d]*?(\d{2,5})/m.exec(text);
      if (prop) return Number(prop[1]);
      const yml = /^server:\s*\n(?:[ \t]+.*\n)*?[ \t]+port:\s*\$?\{?[^}\d\n]*?(\d{2,5})/m.exec(text);
      return yml ? Number(yml[1]) : null;
    } catch { return null; }
  };
  for (const profile of ['local', 'dev']) {
    for (const ext of ['yml', 'yaml', 'properties']) {
      const port = tryFile(`application-${profile}.${ext}`);
      if (port) return { port, profile };
      if (fs.existsSync(path.join(res, `application-${profile}.${ext}`))) {
        const base = tryFile('application.yml') ?? tryFile('application.yaml') ?? tryFile('application.properties');
        return { port: base ?? 8080, profile };
      }
    }
  }
  const base = tryFile('application.yml') ?? tryFile('application.yaml') ?? tryFile('application.properties');
  return { port: base ?? (fs.existsSync(res) ? 8080 : null), profile: null };
}

function suggestFor(dir: string, root: string): Suggestion | null {
  const name = path.relative(root, dir).replace(/\\/g, '/') || path.basename(dir);
  if (fs.existsSync(path.join(dir, 'pom.xml'))) {
    const mvn = fs.existsSync(path.join(dir, 'mvnw')) || fs.existsSync(path.join(dir, 'mvnw.cmd')) ? wrapperCommand('mvnw') : 'mvn';
    const sp = springPort(dir);
    return { name, cwd: dir, stack: 'maven', port: sp.port, command: `${mvn} spring-boot:run${sp.profile ? ` -Dspring-boot.run.profiles=${sp.profile}` : ''}` };
  }
  if (fs.existsSync(path.join(dir, 'build.gradle')) || fs.existsSync(path.join(dir, 'build.gradle.kts'))) {
    const gw = fs.existsSync(path.join(dir, 'gradlew')) || fs.existsSync(path.join(dir, 'gradlew.bat')) ? wrapperCommand('gradlew') : 'gradle';
    const sp = springPort(dir);
    return { name, cwd: dir, stack: 'gradle', port: sp.port, command: `${gw} bootRun${sp.profile ? ` --args=--spring.profiles.active=${sp.profile}` : ''}` };
  }
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg) {
    const scripts = (pkg['scripts'] ?? {}) as Record<string, string>;
    const script = scripts['dev'] ? 'dev' : scripts['start'] ? 'start' : scripts['serve'] ? 'serve' : null;
    if (!script) return null;
    const deps = { ...(pkg['dependencies'] as Record<string, string> ?? {}), ...(pkg['devDependencies'] as Record<string, string> ?? {}) };
    const body = scripts[script] ?? '';
    const flag = /--port[ =](\d{2,5})|-p (\d{2,5})|PORT=(\d{2,5})/.exec(body);
    let port: number | null = flag ? Number(flag[1] ?? flag[2] ?? flag[3]) : null;
    if (!port && 'vite' in deps) port = 5173;
    if (!port && 'next' in deps) port = 3000;
    if (!port && ('react-scripts' in deps)) port = 3000;
    const pm = packageManager(dir, root);
    return { name, cwd: dir, stack: 'node', port, command: pm === 'npm' ? `npm run ${script}` : `${pm} ${script}` };
  }
  return null;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'target', 'build', 'dist', '.gradle', '.idea', '.vscode', 'out', '.next']);

/** Look for runnable apps in the project root and two levels below. */
export function suggestProfiles(projectId: string): Suggestion[] {
  const project = getProject(projectId);
  if (!project) throw err('Project not found', 404);
  const root = project.rootPath;
  const out: Suggestion[] = [];
  const visit = (dir: string, depth: number) => {
    const s = suggestFor(dir, root);
    if (s) { out.push(s); if (s.stack !== 'node' || depth > 0) return; }
    if (depth >= 2) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      visit(path.join(dir, e.name), depth + 1);
    }
  };
  visit(root, 0);
  const existing = new Set(listProfiles(projectId).map((p) => `${path.resolve(p.cwd)}|${p.command}`));
  return out.filter((s) => !existing.has(`${path.resolve(s.cwd)}|${s.command}`));
}

export function summaryByProject(): Record<string, { total: number; running: number; crashed: number }> {
  const out: Record<string, { total: number; running: number; crashed: number }> = {};
  for (const p of listProjects()) out[p.id] = { total: 0, running: 0, crashed: 0 };
  for (const p of listProfiles()) {
    const s = status(p.id).state;
    const o = (out[p.projectId] ??= { total: 0, running: 0, crashed: 0 });
    o.total += 1;
    if (s === 'running' || s === 'starting') o.running += 1;
    if (s === 'crashed') o.crashed += 1;
  }
  return out;
}

// Remove a deleted project's profiles (stopping anything still running)
eventBus.on('ws:broadcast', (payload) => {
  const p = payload as { type?: string; id?: string };
  if (p.type === 'project.deleted' && p.id) {
    try { deleteProjectProfiles(p.id); } catch { /* db closed */ }
  }
});

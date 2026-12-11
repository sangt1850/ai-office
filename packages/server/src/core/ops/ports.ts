/**
 * Listening ports with owners, and stopping a process after confirmation (ARCHITECTURE 16).
 * The app server itself, its parent chain and the app's own web UI are protected.
 */
import path from 'node:path';
import { listListening } from '../../platform/ports.js';
import { processCwd } from '../../platform/sysinfo.js';
import { stopProcess, isAlive } from '../../platform/process.js';
import { loadConfig } from '../../config.js';
import { listProjects } from '../project-service.js';
import { opsMetrics, type ProcRow } from './metrics.js';

export interface PortRow {
  port: number;
  address: string;
  pid: number;
  name: string | null;
  cmd: string | null;
  owner: ProcRow['owner'];
  protectedReason: string | null;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..');
const norm = (s: string) => s.replace(/\\/g, '/').toLowerCase();

/** Processes that must not be stopped from the app, with the reason shown in the UI. */
export function protectedPids(rows: ProcRow[]): Map<number, string> {
  const out = new Map<number, string>();
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  out.set(process.pid, 'AI Office 서버 자신');
  // Parent chain: pnpm/concurrently/terminal that launched the server
  let cur = byPid.get(process.pid)?.ppid ?? process.ppid;
  for (let i = 0; i < 12 && cur && cur > 4; i++) {
    if (!out.has(cur)) out.set(cur, 'AI Office 서버를 띄운 상위 프로세스');
    cur = byPid.get(cur)?.ppid ?? 0;
  }
  const web = norm(path.join(REPO_ROOT, 'packages', 'web'));
  for (const r of rows) {
    if (r.pid <= 4) out.set(r.pid, '시스템 프로세스');
    else if (norm(r.cmd).includes(web)) out.set(r.pid, 'AI Office 웹 화면');
  }
  return out;
}

export async function listPorts(): Promise<PortRow[]> {
  const [ports, procs] = await Promise.all([listListening(), opsMetrics.processes()]);
  let rows = procs?.rows ?? [];
  // The cached snapshot may predate a server that just started (a Windows process query takes about a
  // second, so even a fresh one can miss a child spawned meanwhile); read it again once if so.
  if (ports.some((p) => p.pid > 4 && !rows.some((r) => r.pid === p.pid))) {
    rows = (await opsMetrics.refreshProcesses())?.rows ?? rows;
  }
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const prot = protectedPids(rows);
  const { port: appPort, webPort } = loadConfig().server;
  const projects = listProjects().map((p) => ({ id: p.id, name: p.name, root: norm(path.resolve(p.rootPath)) }));

  return ports.map((p) => {
    const proc = byPid.get(p.pid);
    let owner = proc?.owner ?? null;
    if (!owner && p.pid > 0) {
      // Linux: guess the project from the process working directory
      const cwd = processCwd(p.pid);
      const hit = cwd ? projects.find((pr) => norm(cwd).startsWith(pr.root)) : undefined;
      if (hit) owner = { kind: 'devserver', projectId: hit.id, projectName: hit.name, label: '폴더 기준 추정' };
    }
    const reason = prot.get(p.pid)
      ?? (p.port === appPort ? 'AI Office 서버 포트' : p.port === webPort ? 'AI Office 웹 화면 포트' : null);
    return { port: p.port, address: p.address, pid: p.pid, name: proc?.name ?? null, cmd: proc?.cmd ?? null, owner, protectedReason: reason };
  });
}

function fail(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

/** Stop the process that listens on `port` (both must still match, to avoid PID reuse). */
export async function killPortProcess(port: number, pid: number): Promise<{ stopped: boolean }> {
  if (!Number.isInteger(pid) || pid <= 0) throw fail('잘못된 PID', 400);
  const rows = await listPorts();
  const row = rows.find((r) => r.port === port && r.pid === pid);
  if (!row) throw fail('이미 종료됐거나 포트를 쓰는 프로세스가 바뀌었습니다. 목록을 새로고침하세요.', 409);
  if (row.protectedReason) throw fail(`종료할 수 없습니다: ${row.protectedReason}`, 403);
  await stopProcess(pid);
  const until = Date.now() + 6000;
  while (Date.now() < until && isAlive(pid)) await new Promise((r) => setTimeout(r, 150));
  return { stopped: !isAlive(pid) };
}

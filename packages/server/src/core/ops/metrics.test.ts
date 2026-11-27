import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resetConfig } from '../../config.js';
import { tempDir, rm, FIXTURES, waitFor } from '../../test-utils.js';
import { parseMeminfo, parseProcStat, parseWinProcessJson, pickTemperature, cpuPercent, parsePsOutput } from '../../platform/sysinfo.js';
import { parseMounts } from '../../platform/disk.js';

const fx = (n: string) => fs.readFileSync(path.join(FIXTURES, 'ops', n), 'utf-8');

describe('platform parsers', () => {
  it('parses /proc/meminfo with MemAvailable and swap', () => {
    const m = parseMeminfo(fx('proc-meminfo.txt'))!;
    expect(m.total).toBe(16287440 * 1024);
    expect(m.available).toBe(9876543 * 1024);
    expect(m.swapTotal).toBe(2097148 * 1024);
    expect(m.swapFree).toBe(1048574 * 1024);
    expect(parseMeminfo('garbage')).toBeNull();
  });

  it('parses /proc/[pid]/stat including names with spaces and parentheses', () => {
    const java = parseProcStat(fx('proc-stat-java.txt'))!;
    expect(java).toEqual({ pid: 1234, ppid: 1, name: 'java', cpuMs: (4500 + 1500) * 10, rss: 262144 * 4096 });
    const tmux = parseProcStat(fx('proc-stat-paren.txt'))!;
    expect(tmux.name).toBe('tmux: server (1)');
    expect(tmux.ppid).toBe(1);
    expect(tmux.cpuMs).toBe(150);
  });

  it('parses Windows CIM process JSON (numbers or strings, unicode names, bad rows skipped)', () => {
    const rows = parseWinProcessJson(fx('win-processes.json'));
    expect(rows).toHaveLength(3);
    const java = rows.find((r) => r.pid === 4120)!;
    expect(java).toMatchObject({ ppid: 880, name: 'java.exe', cpuMs: 20000, rss: 734003200 });
    expect(rows.find((r) => r.pid === 880)!.name).toBe('코드.exe');
    expect(parseWinProcessJson('{"ProcessId":5,"Name":"x"}')).toHaveLength(1);
    expect(parseWinProcessJson('not json')).toEqual([]);
  });

  it('parses macOS ps output', () => {
    const rows = parsePsOutput('  101     1  2048   01:02.50 /usr/bin/node server.js\n');
    expect(rows[0]).toMatchObject({ pid: 101, ppid: 1, rss: 2048 * 1024, cpuMs: 62500, name: 'node server.js' });
  });

  it('keeps real filesystems from /proc/mounts once per device', () => {
    expect(parseMounts(fx('proc-mounts.txt'))).toEqual([
      { device: '/dev/nvme0n1p2', mount: '/', fsType: 'ext4' },
      { device: '/dev/sda1', mount: '/mnt/data disk', fsType: 'ext4' },
      { device: '/dev/sdb1', mount: '/media/usb', fsType: 'exfat' },
    ]);
  });

  it('prefers CPU sensors for temperature', () => {
    expect(pickTemperature([{ type: 'acpitz', milli: 90000 }, { type: 'x86_pkg_temp', milli: 61500 }])).toBe(61.5);
    expect(pickTemperature([{ type: 'acpitz', milli: 45000 }])).toBe(45);
    expect(pickTemperature([{ type: 'x', milli: NaN }])).toBeNull();
  });

  it('computes CPU busy share between samples', () => {
    expect(cpuPercent({ idle: 100, total: 200 }, { idle: 150, total: 400 })).toBe(75);
    expect(cpuPercent({ idle: 1, total: 1 }, { idle: 1, total: 1 })).toBe(0);
  });
});

describe('ops metrics + API', () => {
  let app: FastifyInstance;
  let dataDir: string;
  let proj: string;
  let m: typeof import('./metrics.js');

  beforeAll(async () => {
    dataDir = tempDir('ops');
    proj = tempDir('ops-proj');
    process.env['AI_OFFICE_DATA_DIR'] = dataDir;
    resetConfig();
    const { buildApp } = await import('../../app.js');
    app = await buildApp();
    m = await import('./metrics.js');
    await app.inject({ method: 'POST', url: '/api/projects', payload: { rootPath: proj, name: 'opsproj' } });
  });
  afterAll(async () => {
    m.opsMetrics.stop();
    await app.close();
    (await import('../../db/index.js')).closeDb();
    rm(dataDir); rm(proj);
  });

  it('builds process trees', () => {
    const children = m.childrenMap([{ pid: 1, ppid: 0 }, { pid: 2, ppid: 1 }, { pid: 3, ppid: 2 }, { pid: 4, ppid: 1 }, { pid: 5, ppid: 9 }, { pid: 6, ppid: 6 }]);
    expect(m.subtree(2, children).sort()).toEqual([2, 3]);
    expect(m.subtree(1, children).sort()).toEqual([1, 2, 3, 4]);
  });

  it('samples the host and reports it in the overview', async () => {
    m.opsMetrics.tick();
    const s = m.opsMetrics.tick();
    expect(s.memTotal).toBeGreaterThan(0);
    expect(s.cpu).toBeGreaterThanOrEqual(0);
    expect(s.app.rss).toBeGreaterThan(0);
    await m.opsMetrics.refreshDisks(true);
    const ov = (await app.inject({ method: 'GET', url: '/api/ops/overview' })).json();
    expect(ov.host.cpuCount).toBeGreaterThan(0);
    expect(ov.latest.memTotal).toBeGreaterThan(0);
    expect(ov.history.length).toBeGreaterThanOrEqual(2);
    expect(ov.disks.length).toBeGreaterThan(0);
    expect(ov.projects).toEqual([expect.objectContaining({ name: 'opsproj', terminals: 0, usage: null })]);
    expect(ov.top).toBeNull();
  });

  it('lists processes with this server marked as the app', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/ops/processes' })).json();
    expect(r.rows.length).toBeGreaterThan(3);
    const self = r.rows.find((p: { pid: number }) => p.pid === process.pid);
    expect(self.owner).toMatchObject({ kind: 'app' });
    const ov = (await app.inject({ method: 'GET', url: '/api/ops/overview' })).json();
    expect(ov.top).toHaveLength(5);
    expect(ov.projects[0].usage).toEqual({ cpu: 0, rss: 0, processes: 0 });
  }, 30_000);

  it('raises and clears alerts on threshold changes, and validates rules', async () => {
    const events: { active: boolean; alert: { key: string } }[] = [];
    const { eventBus } = await import('../../event-bus.js');
    const on = (p: unknown) => { const x = p as { type: string; active: boolean; alert: { key: string } }; if (x.type === 'ops.alert') events.push(x); };
    eventBus.on('ws:broadcast', on);
    expect((await app.inject({ method: 'PUT', url: '/api/ops/alert-rules', payload: { cpuPct: 500 } })).statusCode).toBe(400);
    await app.inject({ method: 'PUT', url: '/api/ops/alert-rules', payload: { memPct: 0, memMin: 0, diskFreePct: 100 } });
    m.opsMetrics.tick();
    expect(m.opsMetrics.activeAlerts().map((a) => a.key)).toContain('mem');
    expect(m.opsMetrics.activeAlerts().some((a) => a.key.startsWith('disk:'))).toBe(true);
    m.opsMetrics.tick(); // still over: no duplicate event
    expect(events.filter((e) => e.active && e.alert.key === 'mem')).toHaveLength(1);
    await app.inject({ method: 'PUT', url: '/api/ops/alert-rules', payload: { memPct: 90, memMin: 2, diskFreePct: 10 } });
    expect(events.some((e) => !e.active && e.alert.key === 'mem')).toBe(true);
    const ov = (await app.inject({ method: 'GET', url: '/api/ops/overview' })).json();
    expect(ov.rules).toMatchObject({ memPct: 90, diskFreePct: 10 });
  });

  it('measures folders with heavy subfolders and stores scan results', async () => {
    const du = await import('./disk-usage.js');
    fs.mkdirSync(path.join(proj, 'web', 'node_modules', 'a', 'build'), { recursive: true });
    fs.mkdirSync(path.join(proj, 'api', 'target'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'web', 'node_modules', 'a', 'build', 'x.js'), 'x'.repeat(5000));
    fs.writeFileSync(path.join(proj, 'api', 'target', 'app.jar'), 'y'.repeat(3000));
    fs.writeFileSync(path.join(proj, 'README.md'), 'z'.repeat(100));
    const r = await du.measureFolder(proj);
    expect(r.bytes).toBe(8100);
    expect(r.files).toBe(3);
    expect(r.breakdown.map((b) => [b.name, b.bytes])).toEqual([['web/node_modules', 5000], ['api/target', 3000]]);
    expect((await du.measureFolder(proj, { maxEntries: 2 })).truncated).toBe(true);

    expect((await app.inject({ method: 'POST', url: '/api/ops/disk-usage/scan' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/ops/disk-usage/scan' })).statusCode).toBe(409);
    await du.waitScan();
    await waitFor(() => !du.scanState().running);
    const res = (await app.inject({ method: 'GET', url: '/api/ops/disk-usage' })).json();
    const p = res.results.find((x: { kind: string }) => x.kind === 'project');
    expect(p).toMatchObject({ label: 'opsproj', bytes: 8100 });
    expect(p.breakdown[0]).toMatchObject({ name: 'web/node_modules', hint: expect.stringContaining('install') });
    expect(res.results.some((x: { kind: string }) => x.kind === 'app')).toBe(true);
  });

  it('serves minute history', async () => {
    const { getDb } = await import('../../db/index.js');
    const ts = new Date(Date.now() - 30 * 60_000).toISOString().slice(0, 16);
    getDb().prepare('INSERT OR REPLACE INTO metric_minute (ts, cpu, mem, swap, load1, temp) VALUES (?, 12.5, 40, NULL, NULL, 55)').run(ts);
    const r = (await app.inject({ method: 'GET', url: '/api/ops/history?hours=1' })).json();
    expect(r.points).toContainEqual({ ts, cpu: 12.5, mem: 40, swap: null, load1: null, temp: 55 });
    expect((await app.inject({ method: 'GET', url: '/api/ops/history?hours=999' })).statusCode).toBe(400);
  });
});

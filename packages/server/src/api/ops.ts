import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { opsMetrics, AlertRulesSchema, type ProcRow } from '../core/ops/metrics.js';
import { cleanupHint, scanResults, scanState, startScan } from '../core/ops/disk-usage.js';
import { listProjects } from '../core/project-service.js';
import { terminalService } from '../core/terminal-service.js';
import { summaryByProject } from '../core/ops/devserver.js';
import { summaryByProject as probeSummary } from '../core/ops/probes.js';
import { summaryByProject as gitSummary } from '../core/ops/git-status.js';
import { summaryByProject as issueSummary } from '../core/ops/issues/store.js';

/** Per-project summary rows for the dashboard. Later phases add dev servers, probes, issues, git. */
function projectRows(procs: ProcRow[] | null) {
  const live = terminalService.liveProcesses();
  const dev = summaryByProject();
  const probes = probeSummary();
  const git = gitSummary();
  const issues = issueSummary();
  return listProjects().map((p) => {
    const mine = procs?.filter((r) => r.owner?.projectId === p.id) ?? [];
    return {
      id: p.id,
      name: p.name,
      rootPath: p.rootPath,
      terminals: live.filter((t) => t.projectId === p.id).length,
      devservers: dev[p.id] ?? { total: 0, running: 0, crashed: 0 },
      probes: probes[p.id] ?? { total: 0, down: 0, up: 0 },
      git: git[p.id] ?? null,
      issues: issues[p.id] ?? { open: 0, new24h: 0, regressed: 0 },
      usage: procs ? { cpu: round1(mine.reduce((a, r) => a + r.cpu, 0)), rss: mine.reduce((a, r) => a + r.rss, 0), processes: mine.length } : null,
    };
  });
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function registerOpsRoutes(app: FastifyInstance): void {
  app.get('/api/ops/overview', async () => {
    const procs = opsMetrics.cachedProcesses();
    const rows = procs?.rows ?? null;
    return {
      host: opsMetrics.host(),
      uptimeSec: Math.round((await import('node:os')).uptime()),
      latest: opsMetrics.latest(),
      history: opsMetrics.history(),
      alerts: opsMetrics.activeAlerts(),
      disks: opsMetrics.diskList(),
      projects: projectRows(rows),
      top: rows ? [...rows].sort((a, b) => b.cpu - a.cpu || b.rss - a.rss).slice(0, 5) : null,
      topMem: rows ? [...rows].sort((a, b) => b.rss - a.rss).slice(0, 5) : null,
      processesAt: procs?.at ?? null,
      rules: opsMetrics.rules(),
    };
  });

  app.get('/api/ops/history', async (request, reply) => {
    const q = z.object({ hours: z.coerce.number().int().min(1).max(168).default(24) }).safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'Invalid query' });
    return { points: opsMetrics.minuteHistory(q.data.hours) };
  });

  app.get('/api/ops/processes', async () => {
    const p = await opsMetrics.processes();
    return { at: p?.at ?? null, warm: p?.warm ?? false, rows: p?.rows ?? [] };
  });

  app.get('/api/ops/disks', async () => ({ disks: await opsMetrics.refreshDisks(true) }));

  app.get('/api/ops/alert-rules', async () => opsMetrics.rules());
  app.put('/api/ops/alert-rules', async (request, reply) => {
    const parsed = AlertRulesSchema.partial().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid body' });
    return opsMetrics.saveRules(parsed.data);
  });

  app.get('/api/ops/disk-usage', async () => ({
    state: scanState(),
    results: scanResults().map((r) => ({ ...r, breakdown: r.breakdown.map((b) => ({ ...b, hint: cleanupHint(b.name) })) })),
  }));
  app.post('/api/ops/disk-usage/scan', async (_request, reply) => {
    const started = startScan();
    if (!started) return reply.code(409).send({ error: '이미 계산 중입니다' });
    return { state: scanState() };
  });
}

import type { FastifyInstance } from 'fastify';
import { HookReportSchema } from '@ai-office/shared';
import { parseHookInput } from '../claude/hook-input.js';
import { statusService } from '../core/status-service.js';
import { scheduleScan } from '../core/ratchet.js';

const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function registerHookRoutes(app: FastifyInstance): void {
  /** Called by the status-report hook script. Always answers fast; never blocks Claude Code. */
  app.post('/api/hooks/:event', async (req, reply) => {
    if (!LOCAL.has(req.ip)) return reply.code(403).send({ error: 'localhost only' });
    const parsed = HookReportSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid hook report' });
    const ev = parseHookInput(parsed.data.payload);
    if (!ev) return reply.code(400).send({ error: 'Invalid hook payload' });
    const status = statusService.handleHook(parsed.data.terminalId, parsed.data.projectId, ev);
    // a finished turn may have produced new signals (e.g. hooks that crashed): look for proposals in the background
    if (ev.event === 'Stop' && parsed.data.projectId) scheduleScan(parsed.data.projectId);
    return reply.send({ ok: true, state: status?.state ?? null });
  });
}

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { loadConfig, updateClaudeConfig } from '../config.js';

const ModelName = z.string().trim().max(60).regex(/^[A-Za-z0-9._\-[\]]*$/, 'invalid model name');

const PatchConfigBody = z.object({
  terminalModel: ModelName.optional(),
  oneshotModel: ModelName.optional(),
}).strict();

export function registerConfigRoutes(app: FastifyInstance): void {
  app.get('/api/config', async () => {
    const c = loadConfig();
    return { terminalModel: c.claude.terminalModel, oneshotModel: c.claude.oneshotModel };
  });

  app.patch('/api/config', async (req, reply) => {
    const parsed = PatchConfigBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid body' });
    if (parsed.data.oneshotModel === '') return reply.code(400).send({ error: 'oneshotModel cannot be empty' });
    const c = updateClaudeConfig(parsed.data);
    return reply.send({ terminalModel: c.claude.terminalModel, oneshotModel: c.claude.oneshotModel });
  });
}

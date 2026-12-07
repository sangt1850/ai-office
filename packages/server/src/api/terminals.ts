import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { terminalService } from '../core/terminal-service.js';
import { statusService } from '../core/status-service.js';
import { listProjectSessions } from '../core/session-service.js';
import { getProject } from '../core/project-service.js';

const CreateTerminalBody = z.object({
  cols: z.number().int().min(2).max(1000).default(120),
  rows: z.number().int().min(2).max(500).default(30),
  accountId: z.string().optional(),
  resumeSessionId: z.string().optional(),
  initialPrompt: z.string().max(500).optional(),
});

const SwitchAccountBody = z.object({
  accountId: z.string().min(1),
  cols: z.number().int().min(2).max(1000).default(120),
  rows: z.number().int().min(2).max(500).default(30),
});

const RenameBody = z.object({
  label: z.string().trim().min(1).max(50),
});

const UploadBody = z.object({
  data: z.string().min(1),
  ext: z.enum(['png', 'jpeg', 'jpg', 'gif', 'webp']).default('png'),
});

const AUTO_DELETE_MS = 60 * 1000;

export function registerTerminalRoutes(app: FastifyInstance): void {
  app.get('/api/projects/:id/terminals', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!getProject(id)) return reply.code(404).send({ error: 'Project not found' });
    return terminalService.list(id);
  });

  app.post('/api/projects/:id/terminal', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!getProject(id)) return reply.code(404).send({ error: 'Project not found' });
    const parsed = CreateTerminalBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid body' });
    try {
      const result = terminalService.create(id, parsed.data);
      return reply.code(201).send(result);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Unknown error' });
    }
  });

  /** Status of every open terminal (sidebar dots on first load). */
  app.get('/api/terminals/status', async () => statusService.list());

  app.post('/api/terminals/:ptyId/seen', async (request, reply) => {
    const { ptyId } = request.params as { ptyId: string };
    const s = statusService.markSeen(ptyId);
    if (!s) return reply.code(404).send({ error: 'Terminal not found' });
    return reply.send(s);
  });

  app.patch('/api/terminals/:ptyId', async (request, reply) => {
    const { ptyId } = request.params as { ptyId: string };
    const parsed = RenameBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'label must be 1-50 characters' });
    if (!terminalService.rename(ptyId, parsed.data.label)) return reply.code(404).send({ error: 'Terminal not found' });
    return reply.code(200).send({ ok: true, label: parsed.data.label });
  });

  app.post('/api/terminals/:ptyId/switch-account', async (request, reply) => {
    const { ptyId } = request.params as { ptyId: string };
    const parsed = SwitchAccountBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'accountId is required' });
    if (!terminalService.has(ptyId)) return reply.code(404).send({ error: 'Terminal not found' });
    try {
      const { accountId, cols, rows } = parsed.data;
      return reply.code(201).send(await terminalService.switchAccount(ptyId, accountId, { cols, rows }));
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Unknown error' });
    }
  });

  app.delete('/api/terminals/:ptyId', async (request, reply) => {
    const { ptyId } = request.params as { ptyId: string };
    if (!terminalService.destroy(ptyId)) return reply.code(404).send({ error: 'Terminal not found' });
    return reply.code(204).send();
  });

  app.get('/api/projects/:id/sessions', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!getProject(id)) return reply.code(404).send({ error: 'Project not found' });
    return listProjectSessions(id);
  });

  // Upload image from clipboard paste → save to project, return path
  app.post('/api/projects/:id/upload-image', { bodyLimit: 20 * 1024 * 1024 }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const project = getProject(id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const parsed = UploadBody.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'No image data' });

    const fileName = `screenshot-${randomUUID().slice(0, 8)}.${parsed.data.ext}`;
    const uploadDir = path.join(project.rootPath, '.aioffice', 'uploads');
    fs.mkdirSync(uploadDir, { recursive: true });

    const filePath = path.join(uploadDir, fileName);
    fs.writeFileSync(filePath, Buffer.from(parsed.data.data, 'base64'));

    setTimeout(() => {
      try { fs.unlinkSync(filePath); } catch { /* already gone */ }
    }, AUTO_DELETE_MS);

    return reply.code(201).send({ path: `.aioffice/uploads/${fileName}`, absolutePath: filePath });
  });
}

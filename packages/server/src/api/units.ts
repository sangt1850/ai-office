import type { FastifyInstance } from 'fastify';
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';
import { eventBus } from '../event-bus.js';
import { getUnit, deleteUnit } from '../core/project-service.js';
import { updateUnit } from '../core/unit-service.js';
import { generateAndSaveProfile } from '../core/profile-generator.js';

const PatchUnitBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  stack: z.string().max(200).optional(),
});
const PutFileBody = z.object({ content: z.string().max(5 * 1024 * 1024) });

/** Allowed file names inside .aioffice/ to prevent path traversal */
const ALLOWED_FILES = new Set(['profile', 'map', 'readme', 'rules', 'notes']);

function resolveAiOfficeFile(unitPath: string, name: string): string | null {
  // Sanitize: only allow simple alphanumeric names (no slashes, dots, etc.)
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) return null;
  if (!ALLOWED_FILES.has(name)) return null;
  return path.join(unitPath, '.aioffice', `${name}.md`);
}

export function registerUnitRoutes(app: FastifyInstance): void {
  // GET /api/units/:id
  app.get('/api/units/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const unit = getUnit(id);
      if (!unit) {
        return reply.code(404).send({ error: 'Unit not found' });
      }
      return reply.send(unit);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // DELETE /api/units/:id
  app.delete('/api/units/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const unit = getUnit(id);
      if (!unit) {
        return reply.code(404).send({ error: 'Unit not found' });
      }
      await deleteUnit(id);
      eventBus.emit('ws:broadcast', { type: 'unit.deleted', id, projectId: unit.projectId });
      return reply.code(204).send();
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // PATCH /api/units/:id
  app.patch('/api/units/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const unit = getUnit(id);
      if (!unit) {
        return reply.code(404).send({ error: 'Unit not found' });
      }
      const parsed = PatchUnitBody.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid unit patch' });
      }
      const body = parsed.data;
      const updated = updateUnit(id, { name: body.name, stack: body.stack });
      eventBus.emit('ws:broadcast', { type: 'unit.updated', unit: updated });
      return reply.send(updated);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // POST /api/units/:id/profile
  app.post('/api/units/:id/profile', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const unit = getUnit(id);
      if (!unit) {
        return reply.code(404).send({ error: 'Unit not found' });
      }
      const profile = await generateAndSaveProfile(unit.path, unit.name);
      eventBus.emit('ws:broadcast', { type: 'unit.updated', unit: { ...unit, profile } });
      return reply.send({ profile });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // GET /api/units/:id/files/:name
  app.get('/api/units/:id/files/:name', async (req, reply) => {
    try {
      const { id, name } = req.params as { id: string; name: string };
      const unit = getUnit(id);
      if (!unit) {
        return reply.code(404).send({ error: 'Unit not found' });
      }
      const filePath = resolveAiOfficeFile(unit.path, name);
      if (!filePath) {
        return reply.code(400).send({ error: 'Invalid file name' });
      }
      if (!fs.existsSync(filePath)) {
        return reply.code(404).send({ error: 'File not found' });
      }
      const content = fs.readFileSync(filePath, 'utf-8');
      return reply.send({ name, content });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // PUT /api/units/:id/files/:name
  app.put('/api/units/:id/files/:name', async (req, reply) => {
    try {
      const { id, name } = req.params as { id: string; name: string };
      const unit = getUnit(id);
      if (!unit) {
        return reply.code(404).send({ error: 'Unit not found' });
      }
      const filePath = resolveAiOfficeFile(unit.path, name);
      if (!filePath) {
        return reply.code(400).send({ error: 'Invalid file name' });
      }
      const parsed = PutFileBody.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'content must be a string' });
      }
      const body = parsed.data;
      const dir = path.dirname(filePath);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(filePath, body.content, 'utf-8');
      eventBus.emit('ws:broadcast', { type: 'unit.updated', unitId: id, file: name });
      return reply.send({ ok: true, name });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });
}

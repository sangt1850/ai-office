import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import { z } from 'zod';
import { UnitKind } from '@ai-office/shared';
import { eventBus } from '../event-bus.js';
import {
  createProject,
  getProject,
  listProjects,
  deleteProject,
  scanUnits,
  confirmUnits,
  listUnits,
  updateProject,
} from '../core/project-service.js';
import { inspectFolder } from '../core/project-inspect.js';
import { scanUnitsFromDir } from '../core/unit-scanner.js';
import {
  installStatusHook,
  isStatusHookInstalled,
  previewStatusHook,
  uninstallStatusHook,
} from '../core/hook-installer.js';
import { terminalService } from '../core/terminal-service.js';

const CreateProjectBody = z.object({
  rootPath: z.string().min(1),
  name: z.string().min(1).max(100),
  accountId: z.string().optional(),
  harnessMode: z.enum(['personal', 'team']).optional(),
  statusHook: z.boolean().optional(),
});

const PatchProjectBody = z.object({
  name: z.string().min(1).max(100).optional(),
  accountId: z.string().nullable().optional(),
  harnessMode: z.enum(['personal', 'team']).optional(),
}).strict();

const ConfirmUnit = z.object({
  path: z.string().min(1),
  name: z.string().min(1).max(200),
  kind: UnitKind,
  stack: z.string().nullable().optional(),
});
/** Accept both [{...}] and {units: [{...}]} */
const ConfirmUnitsBody = z.union([z.array(ConfirmUnit), z.object({ units: z.array(ConfirmUnit) })]);

export function registerProjectRoutes(app: FastifyInstance): void {
  // GET /api/projects
  app.get('/api/projects', async (_req, reply) => {
    try {
      const projects = listProjects();
      return reply.send(projects);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // POST /api/projects
  app.post('/api/projects', async (req, reply) => {
    try {
      const parsed = CreateProjectBody.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: 'rootPath and name are required' });
      }
      const body = parsed.data;
      if (!fs.existsSync(body.rootPath) || !fs.statSync(body.rootPath).isDirectory()) {
        return reply.code(400).send({ error: `Folder not found: ${body.rootPath}` });
      }
      const projectId = createProject(body.rootPath, body.name, { accountId: body.accountId, harnessMode: body.harnessMode });
      if (body.statusHook) {
        const created = getProject(projectId);
        if (created) {
          installStatusHook(created.rootPath);
          updateProject(projectId, { statusHook: true });
        }
      }
      const project = getProject(projectId);
      eventBus.emit('ws:broadcast', { type: 'project.created', project });
      return reply.code(201).send(project);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // GET /api/projects/:id
  app.get('/api/projects/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const project = getProject(id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }
      return reply.send(project);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // DELETE /api/projects/:id
  app.delete('/api/projects/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const project = getProject(id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }
      terminalService.destroyProject(id);
      if (project.statusHook) {
        try { uninstallStatusHook(project.rootPath); } catch { /* folder may be gone */ }
      }
      await deleteProject(id);
      eventBus.emit('ws:broadcast', { type: 'project.deleted', id });
      return reply.code(204).send();
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // PATCH /api/projects/:id
  app.patch('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!getProject(id)) return reply.code(404).send({ error: 'Project not found' });
    const parsed = PatchProjectBody.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid body' });
    const project = updateProject(id, parsed.data);
    eventBus.emit('ws:broadcast', { type: 'project.updated', project });
    return reply.send(project);
  });

  // GET /api/fs/inspect?path= — folder facts for registration (git, authors, recommended mode)
  app.get('/api/fs/inspect', async (req, reply) => {
    const q = req.query as { path?: string };
    if (!q.path) return reply.code(400).send({ error: 'path is required' });
    return reply.send(inspectFolder(q.path));
  });

  // GET /api/fs/scan?path= — sub-app candidates before the project exists
  app.get('/api/fs/scan', async (req, reply) => {
    const q = req.query as { path?: string };
    if (!q.path || !fs.existsSync(q.path)) return reply.code(400).send({ error: 'Folder not found' });
    return reply.send({ candidates: scanUnitsFromDir(q.path) });
  });

  // Status hook: preview (by project or by folder before registration), install, uninstall
  app.get('/api/status-hook/preview', async (req, reply) => {
    const q = req.query as { rootPath?: string; projectId?: string; install?: string };
    let root = q.rootPath;
    if (q.projectId) root = getProject(q.projectId)?.rootPath;
    if (!root || !fs.existsSync(root)) return reply.code(400).send({ error: 'Folder not found' });
    try {
      return reply.send(previewStatusHook(root, q.install !== 'false'));
    } catch (err) {
      return reply.code(422).send({ error: (err as Error).message });
    }
  });

  app.get('/api/projects/:id/status-hook', async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = getProject(id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    return reply.send({ enabled: project.statusHook, installed: isStatusHookInstalled(project.rootPath) });
  });

  app.post('/api/projects/:id/status-hook', async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = getProject(id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    try {
      installStatusHook(project.rootPath);
    } catch (err) {
      return reply.code(422).send({ error: (err as Error).message });
    }
    const updated = updateProject(id, { statusHook: true });
    eventBus.emit('ws:broadcast', { type: 'project.updated', project: updated });
    return reply.send({ enabled: true, installed: isStatusHookInstalled(project.rootPath) });
  });

  app.delete('/api/projects/:id/status-hook', async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = getProject(id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    try {
      uninstallStatusHook(project.rootPath);
    } catch (err) {
      return reply.code(422).send({ error: (err as Error).message });
    }
    const updated = updateProject(id, { statusHook: false });
    eventBus.emit('ws:broadcast', { type: 'project.updated', project: updated });
    return reply.send({ enabled: false, installed: isStatusHookInstalled(project.rootPath) });
  });

  // POST /api/projects/:id/scan
  app.post('/api/projects/:id/scan', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const project = getProject(id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }
      const candidates = await scanUnits(id);
      return reply.send({ candidates });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // GET /api/projects/:id/units
  app.get('/api/projects/:id/units', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const project = getProject(id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }
      const units = listUnits(id);
      return reply.send(units);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // PUT /api/projects/:id/units
  app.put('/api/projects/:id/units', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const project = getProject(id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }
      const parsed = ConfirmUnitsBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'units must be an array of {path, name, kind}' });
      }
      const arr = Array.isArray(parsed.data) ? parsed.data : parsed.data.units;
      const units = confirmUnits(id, arr);
      eventBus.emit('ws:broadcast', { type: 'project.units_confirmed', projectId: id, units });
      return reply.send({ units });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });
}

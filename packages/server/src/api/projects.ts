import type { FastifyInstance } from 'fastify';
import { eventBus } from '../event-bus.js';
import {
  createProject,
  getProject,
  listProjects,
  deleteProject,
  deleteUnit,
  scanUnits,
  confirmUnits,
  listUnits,
  createRoleAgent,
} from '../core/projectService.js';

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
      const body = req.body as { rootPath: string; name: string };
      if (!body.rootPath || !body.name) {
        return reply.code(400).send({ error: 'rootPath and name are required' });
      }
      const projectId = createProject(body.rootPath, body.name);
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
      await deleteProject(id);
      eventBus.emit('ws:broadcast', { type: 'project.deleted', id });
      return reply.code(204).send();
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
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
      // Accept both [{...}] and {units: [{...}]}
      const raw = req.body as unknown;
      const arr = Array.isArray(raw) ? raw : (raw as Record<string, unknown>)?.['units'];
      if (!Array.isArray(arr)) {
        return reply.code(400).send({ error: 'units must be an array' });
      }
      const units = await confirmUnits(id, arr as { path: string; name: string; kind: string }[]);
      eventBus.emit('ws:broadcast', { type: 'project.units_confirmed', projectId: id, units });
      return reply.send({ units });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // POST /api/projects/:id/agents — create a role agent
  app.post('/api/projects/:id/agents', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const project = getProject(id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const body = (req.body ?? {}) as { role: string; name?: string };
      if (!body.role) return reply.code(400).send({ error: 'role is required (planner, tester, reviewer)' });

      const agent = createRoleAgent(id, body.role, body.name);
      eventBus.emit('ws:broadcast', { type: 'unit.updated', unit: agent });
      return reply.code(201).send(agent);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });
}

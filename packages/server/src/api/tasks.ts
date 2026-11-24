import type { FastifyInstance } from 'fastify';
import { eventBus } from '../event-bus.js';
import {
  getTask,
  listTasks,
  getTaskEvents,
  updateTaskStatus,
  commitTask,
  revertTask,
  followupTask,
  getTaskDiff,
} from '../core/taskService.js';
import { steerTask, cancelTask } from '../core/taskRunner.js';

export function registerTaskRoutes(app: FastifyInstance): void {
  // GET /api/projects/:projectId/tasks
  app.get('/api/projects/:projectId/tasks', async (req, reply) => {
    try {
      const { projectId } = req.params as { projectId: string };
      const query = req.query as { status?: string };
      const tasks = listTasks(projectId, query.status);
      return reply.send(tasks);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // GET /api/tasks/:id
  app.get('/api/tasks/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      if (!task) {
        return reply.code(404).send({ error: 'Task not found' });
      }
      return reply.send(task);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // GET /api/tasks/:id/events
  app.get('/api/tasks/:id/events', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      if (!task) {
        return reply.code(404).send({ error: 'Task not found' });
      }
      const events = getTaskEvents(id);
      return reply.send(events);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // POST /api/tasks/:id/steer
  app.post('/api/tasks/:id/steer', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      if (!task) {
        return reply.code(404).send({ error: 'Task not found' });
      }
      const body = req.body as { text: string };
      if (!body.text) {
        return reply.code(400).send({ error: 'text is required' });
      }
      await steerTask(id, body.text);
      const updated = getTask(id);
      eventBus.emit('ws:broadcast', { type: 'task.updated', task: updated });
      return reply.send({ ok: true });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // POST /api/tasks/:id/cancel
  app.post('/api/tasks/:id/cancel', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      if (!task) {
        return reply.code(404).send({ error: 'Task not found' });
      }
      await cancelTask(id);
      updateTaskStatus(id, 'cancelled');
      const updated = getTask(id);
      eventBus.emit('ws:broadcast', { type: 'task.updated', task: updated });
      return reply.send({ ok: true });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // GET /api/tasks/:id/diff
  app.get('/api/tasks/:id/diff', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      if (!task) return reply.code(404).send({ error: 'Task not found' });
      const diffs = await getTaskDiff(id);
      return reply.send(diffs);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // POST /api/tasks/:id/commit
  app.post('/api/tasks/:id/commit', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      if (!task) return reply.code(404).send({ error: 'Task not found' });
      const body = (req.body ?? {}) as { message?: string };
      const result = await commitTask(id, body.message);
      const updated = getTask(id);
      eventBus.emit('ws:broadcast', { type: 'task.updated', task: updated });
      return reply.send(result);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: String(err) });
    }
  });

  // POST /api/tasks/:id/revert
  app.post('/api/tasks/:id/revert', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      if (!task) return reply.code(404).send({ error: 'Task not found' });
      const result = await revertTask(id);
      const updated = getTask(id);
      eventBus.emit('ws:broadcast', { type: 'task.updated', task: updated });
      return reply.send(result);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: String(err) });
    }
  });

  // POST /api/tasks/:id/followup
  app.post('/api/tasks/:id/followup', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const task = getTask(id);
      if (!task) return reply.code(404).send({ error: 'Task not found' });
      const body = req.body as { text: string };
      if (!body.text) return reply.code(400).send({ error: 'text is required' });
      const result = await followupTask(id, body.text);
      eventBus.emit('ws:broadcast', { type: 'task.updated', task: result });
      return reply.send(result);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: String(err) });
    }
  });
}

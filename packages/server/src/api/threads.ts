import type { FastifyInstance } from 'fastify';
import { eventBus } from '../event-bus.js';
import {
  createThread,
  getThread,
  listThreads,
  updateThread,
  deleteThread,
  addMessage,
  getMessages,
} from '../core/threadService.js';
import { createTask } from '../core/taskService.js';
import { routeMessage } from '../core/router.js';
import { runOneshot } from '../core/oneshotService.js';
import { startOrchSession } from '../core/orchestrator-service.js';
import { listUnits } from '../core/projectService.js';

export function registerThreadRoutes(app: FastifyInstance): void {
  // GET /api/projects/:projectId/threads
  app.get('/api/projects/:projectId/threads', async (req, reply) => {
    try {
      const { projectId } = req.params as { projectId: string };
      const threads = listThreads(projectId);
      return reply.send(threads);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // POST /api/projects/:projectId/threads
  app.post('/api/projects/:projectId/threads', async (req, reply) => {
    try {
      const { projectId } = req.params as { projectId: string };
      const body = req.body as { title?: string; focus?: string };
      const thread = createThread(projectId, body.title ?? 'New thread', body.focus ?? 'all');
      eventBus.emit('ws:broadcast', { type: 'thread.created', thread });
      return reply.code(201).send(thread);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // GET /api/threads/:id
  app.get('/api/threads/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const thread = getThread(id);
      if (!thread) return reply.code(404).send({ error: 'Thread not found' });
      return reply.send(thread);
    } catch (err) {
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // PATCH /api/threads/:id
  app.patch('/api/threads/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const thread = getThread(id);
      if (!thread) {
        return reply.code(404).send({ error: 'Thread not found' });
      }
      const body = req.body as Record<string, unknown>;
      const updated = updateThread(id, body);
      eventBus.emit('ws:broadcast', { type: 'thread.updated', thread: updated });
      return reply.send(updated);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // DELETE /api/threads/:id
  app.delete('/api/threads/:id', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const thread = getThread(id);
      if (!thread) {
        return reply.code(404).send({ error: 'Thread not found' });
      }
      deleteThread(id);
      eventBus.emit('ws:broadcast', { type: 'thread.deleted', id });
      return reply.code(204).send();
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // GET /api/threads/:id/messages
  app.get('/api/threads/:id/messages', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const thread = getThread(id);
      if (!thread) {
        return reply.code(404).send({ error: 'Thread not found' });
      }
      const query = req.query as { cursor?: string; limit?: string };
      const cursor = query.cursor;
      const limit = query.limit ? parseInt(query.limit, 10) : 50;
      const messages = getMessages(id, cursor, limit);
      return reply.send(messages);
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // POST /api/threads/:id/messages
  app.post('/api/threads/:id/messages', async (req, reply) => {
    try {
      const { id } = req.params as { id: string };
      const thread = getThread(id);
      if (!thread) {
        return reply.code(404).send({ error: 'Thread not found' });
      }

      const body = req.body as { content?: string; text?: string; role?: string };
      const content = body.content ?? body.text;
      if (!content) {
        return reply.code(400).send({ error: 'content or text is required' });
      }

      // Save the user message
      const userMsg = addMessage(id, 'user', content, null);
      eventBus.emit('ws:broadcast', { type: 'message.created', message: userMsg });

      // Route the message
      const route = await routeMessage(thread, content);

      if (route.type === 'command') {
        // Handle commands: /new, /stop, /commit (stub)
        let systemContent = '';
        const cmd = (route as { type: string; command: string }).command;
        if (cmd === 'new') {
          systemContent = '새 스레드를 시작하려면 왼쪽 사이드바에서 "새 스레드"를 선택하세요.';
        } else if (cmd === 'stop') {
          systemContent = '진행 중인 작업을 중단합니다.';
        } else if (cmd === 'commit') {
          systemContent = '커밋할 작업을 선택하세요.';
        } else if (cmd === 'plan') {
          systemContent = '오케스트레이터가 시작됩니다.';
        } else {
          systemContent = `알 수 없는 명령: ${cmd}`;
        }
        const sysMsg = addMessage(id, 'system', systemContent, null);
        eventBus.emit('ws:broadcast', { type: 'message.created', message: sysMsg });
        return reply.send({ message: sysMsg, route });
      }

      if (route.type === 'ask') {
        // Run oneshot and return answer
        const answer = await runOneshot(thread, content);
        const orchMsg = addMessage(id, 'orch', answer, null);
        eventBus.emit('ws:broadcast', { type: 'message.created', message: orchMsg });
        return reply.send({ message: orchMsg, route });
      }

      if (route.type === 'direct') {
        // Create tasks for each targeted unit (resolve name → id)
        const directRoute = route as { type: string; units: string[]; prompt: string };
        const projectUnits = listUnits(thread.projectId);
        const taskIds: string[] = [];
        for (const unitName of directRoute.units) {
          const unit = projectUnits.find(u => u.name === unitName || u.id === unitName);
          if (!unit) continue;
          const task = createTask({
            threadId: id,
            unitId: unit.id,
            title: content.slice(0, 80),
            prompt: directRoute.prompt ?? content,
            source: 'direct',
          });
          taskIds.push(task.id);
          eventBus.emit('ws:broadcast', { type: 'task.updated', task });
        }
        const orchMsg = addMessage(
          id,
          'orch',
          `${taskIds.length}개 유닛에 작업을 전달했습니다.`,
          { taskIds }
        );
        eventBus.emit('ws:broadcast', { type: 'message.created', message: orchMsg });
        return reply.send({ message: orchMsg, route, taskIds });
      }

      if (route.type === 'orch') {
        // Fire-and-forget: orch session streams results back via WS events
        void startOrchSession(id, content).catch((err) => {
          app.log.error(err, '[orch] startOrchSession failed');
        });
        // Return immediately — the orch response will arrive via WS orch.result event
        return reply.code(202).send({ status: 'orch_started', route });
      }

      // Fallback
      const fallbackMsg = addMessage(id, 'orch', '처리할 수 없는 메시지입니다.', null);
      eventBus.emit('ws:broadcast', { type: 'message.created', message: fallbackMsg });
      return reply.send({ message: fallbackMsg, route });
    } catch (err) {
      app.log.error(err);
      return reply.code(500).send({ error: 'Internal server error' });
    }
  });
}

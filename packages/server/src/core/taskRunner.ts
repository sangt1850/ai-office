// Task runner helpers — steer and cancel for API layer
import { getTask, cancelTask as cancelTaskService, addTaskEvent } from './task-service.js';
import { sessionManager } from '../claude/index.js';

/** Inject a steering message into a running task's session. */
export async function steerTask(taskId: string, text: string): Promise<void> {
  const task = getTask(taskId);
  if (!task?.sessionId) return;

  const injected = sessionManager.sendMessage(task.sessionId, text);
  if (injected) {
    addTaskEvent(taskId, 'steered', { text });
  }
}

/** Cancel a running task. */
export async function cancelTask(taskId: string): Promise<void> {
  cancelTaskService(taskId);
}

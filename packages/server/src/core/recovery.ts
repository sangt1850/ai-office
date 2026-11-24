import { getDb } from '../db/index.js';
import { sessionManager } from '../claude/index.js';
import { addTaskEvent, processQueue } from './task-service.js';
import type { TaskStatus } from '@ai-office/shared';

/**
 * Recover tasks that were in-flight when the server shut down (ARCH 7.2).
 * Called once after DB init, before the HTTP server starts listening.
 */
export async function recoverTasks(): Promise<void> {
  const db = getDb();

  const rows = db.prepare(
    `SELECT id, status, session_id, unit_id FROM task
     WHERE status NOT IN ('done', 'reverted', 'failed', 'cancelled')`
  ).all() as Array<{ id: string; status: TaskStatus; session_id: string | null; unit_id: string }>;

  if (rows.length === 0) return;

  console.log(`[recovery] found ${rows.length} in-flight task(s), recovering...`);

  for (const row of rows) {
    const { id, status, session_id: sessionId } = row;

    switch (status) {
      case 'queued':
        // Already queued — processQueue will pick it up
        console.log(`[recovery] task ${id}: queued → will be processed`);
        break;

      case 'preparing':
        // Reset to queued so it re-prepares
        db.prepare(`UPDATE task SET status = 'queued' WHERE id = ?`).run(id);
        addTaskEvent(id, 'recovered', { from: 'preparing', to: 'queued', reason: 'server_restart' });
        console.log(`[recovery] task ${id}: preparing → queued`);
        break;

      case 'running':
        // Mark interrupted, then resume with context message
        db.prepare(
          `UPDATE task SET status = 'waiting', wait_reason = ? WHERE id = ?`
        ).run('서버 재시작으로 중단됨', id);
        addTaskEvent(id, 'interrupted', { reason: 'server_restart' });

        if (sessionId) {
          // Attempt to resume the existing session
          try {
            const task = db.prepare(`SELECT * FROM task WHERE id = ?`).get(id) as Record<string, unknown>;
            const unitRow = db.prepare(`SELECT path FROM unit WHERE id = ?`).get(task['unit_id']) as Record<string, unknown> | undefined;
            if (unitRow) {
              const { loadConfig } = await import('../config.js');
              const config = loadConfig();
              const runner = await sessionManager.startSession(
                {
                  sessionId,
                  resume: sessionId,
                  cwd: unitRow['path'] as string,
                  model: config.claude.unitModel,
                  effort: config.claude.unitEffort,
                  kind: 'unit',
                },
                '서버 재시작으로 중단됨. git status로 현재 상태를 확인하고 이어서 진행하라',
              );
              db.prepare(`UPDATE task SET status = 'running', session_id = ? WHERE id = ?`).run(runner.sessionId, id);
              addTaskEvent(id, 'resumed', { sessionId: runner.sessionId, reason: 'server_restart_recovery' });
              console.log(`[recovery] task ${id}: running → resumed session ${runner.sessionId}`);
            }
          } catch (err) {
            console.error(`[recovery] task ${id}: failed to resume session:`, err);
            db.prepare(`UPDATE task SET status = 'failed', wait_reason = ? WHERE id = ?`)
              .run('서버 재시작 후 세션 복원 실패', id);
            addTaskEvent(id, 'recovery_failed', { error: String(err) });
          }
        } else {
          // No session ID — re-queue
          db.prepare(`UPDATE task SET status = 'queued', wait_reason = NULL WHERE id = ?`).run(id);
          addTaskEvent(id, 'recovered', { from: 'running', to: 'queued', reason: 'no_session' });
          console.log(`[recovery] task ${id}: running (no session) → queued`);
        }
        break;

      case 'waiting':
        // Permission-waiting tasks: re-queue (permission will be re-requested on run)
        db.prepare(`UPDATE task SET status = 'queued', wait_reason = NULL WHERE id = ?`).run(id);
        addTaskEvent(id, 'recovered', { from: 'waiting', to: 'queued', reason: 'server_restart' });
        console.log(`[recovery] task ${id}: waiting → queued`);
        break;

      case 'checking':
        // Re-run checks stub: set to review
        db.prepare(`UPDATE task SET status = 'review' WHERE id = ?`).run(id);
        addTaskEvent(id, 'recovered', { from: 'checking', to: 'review', reason: 'server_restart' });
        console.log(`[recovery] task ${id}: checking → review`);
        break;

      case 'review':
        // Keep as-is — user will decide
        console.log(`[recovery] task ${id}: review → kept`);
        break;

      default:
        console.log(`[recovery] task ${id}: status=${status} → no action`);
    }
  }

  // Kick the queue after recovery
  await processQueue();
  console.log('[recovery] done');
}

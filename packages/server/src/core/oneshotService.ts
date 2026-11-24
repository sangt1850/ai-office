// Oneshot Q&A service for the ask route
import { getDb } from '../db/index.js';
import { runOneshot as claudeRunOneshot } from '../claude/index.js';
import type { Thread } from '@ai-office/shared';

/**
 * Run a oneshot query against a unit.
 * Looks up units in the thread's project and runs the question as oneshot haiku.
 */
export async function runOneshot(thread: Thread, question: string): Promise<string> {
  // Find units for this thread's project
  const db = getDb();
  const units = db.prepare(`SELECT * FROM unit WHERE project_id = ?`).all(thread.projectId);

  // Pick the focused unit if any, otherwise first unit
  let unitPath: string | null = null;
  if (thread.focus && thread.focus !== 'all') {
    const focusedUnit = units.find(
      u => (u as Record<string, unknown>)['name'] === thread.focus ||
           (u as Record<string, unknown>)['id'] === thread.focus
    );
    unitPath = focusedUnit ? String((focusedUnit as Record<string, unknown>)['path']) : null;
  }
  if (!unitPath && units.length > 0) {
    unitPath = String((units[0] as Record<string, unknown>)['path']);
  }

  if (!unitPath) {
    return 'No units configured for this project.';
  }

  try {
    const result = await claudeRunOneshot({
      prompt: question,
      cwd: unitPath,
    });
    return result.text || '(no response)';
  } catch (err) {
    return `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

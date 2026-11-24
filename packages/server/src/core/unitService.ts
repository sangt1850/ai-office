// Unit CRUD helpers
import { getDb } from '../db/index.js';
import type { Unit } from '@ai-office/shared';

function rowToUnit(row: Record<string, unknown>): Unit {
  return {
    id: row['id'] as string,
    projectId: row['project_id'] as string,
    name: row['name'] as string,
    path: row['path'] as string,
    kind: row['kind'] as Unit['kind'],
    stack: (row['stack'] as string | null) ?? null,
    status: (row['status'] as Unit['status']) ?? 'idle',
    createdAt: row['created_at'] as string,
  };
}

export function getUnit(id: string): Unit | undefined {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM unit WHERE id = ?`).get(id);
  if (!row) return undefined;
  return rowToUnit(row);
}

export function updateUnit(id: string, updates: { name?: string; stack?: string }): Unit | undefined {
  const db = getDb();
  const fields: string[] = [];
  const values: unknown[] = [];

  if (updates.name !== undefined) { fields.push('name = ?'); values.push(updates.name); }
  if (updates.stack !== undefined) { fields.push('stack = ?'); values.push(updates.stack); }

  if (fields.length > 0) {
    values.push(id);
    db.prepare(`UPDATE unit SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  }

  const row = db.prepare(`SELECT * FROM unit WHERE id = ?`).get(id);
  if (!row) return undefined;
  return rowToUnit(row);
}

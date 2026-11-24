import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/index.js';
import { normalizePath } from '../platform/index.js';
import { scanUnitsFromDir, type UnitCandidate } from './unit-scanner.js';
import { cancelTask } from './task-service.js';
import { sessionManager } from '../claude/index.js';
import type { Project, Unit } from '@ai-office/shared';

function rowToProject(row: Record<string, unknown>): Project {
  return {
    id: row['id'] as string,
    name: row['name'] as string,
    rootPath: row['root_path'] as string,
    createdAt: row['created_at'] as string,
    archivedAt: (row['archived_at'] as string | null) ?? null,
  };
}

function rowToUnit(row: Record<string, unknown>): Unit {
  return {
    id: row['id'] as string,
    projectId: row['project_id'] as string,
    name: row['name'] as string,
    path: row['path'] as string,
    kind: row['kind'] as Unit['kind'],
    stack: (row['stack'] as string | null) ?? null,
    role: (row['role'] as Unit['role']) ?? null,
    status: (row['status'] as Unit['status']) ?? 'idle',
    createdAt: row['created_at'] as string,
  };
}

export function createProject(rootPath: string, name?: string): string {
  const db = getDb();
  const id = randomUUID();
  const resolvedPath = normalizePath(rootPath);
  const derivedName = name ?? path.basename(resolvedPath);

  db.prepare(
    `INSERT INTO project (id, name, root_path) VALUES (?, ?, ?)`
  ).run(id, derivedName, resolvedPath);

  return id;
}

export function getProject(id: string): Project | undefined {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM project WHERE id = ?`).get(id);
  if (!row) return undefined;
  return rowToProject(row);
}

export function listProjects(): Project[] {
  const db = getDb();
  return db.prepare(`SELECT * FROM project WHERE archived_at IS NULL ORDER BY created_at DESC`).all().map(rowToProject);
}

export async function deleteProject(id: string): Promise<void> {
  const db = getDb();

  // Cancel all in-flight tasks and stop sessions for this project's units
  const units = listUnits(id);
  for (const unit of units) {
    await cleanupUnit(unit.id);
  }

  // Delete all related data (threads → messages, tasks → task_events, units, sessions, shared_history)
  const threadIds = db.prepare(`SELECT id FROM thread WHERE project_id = ?`).all(id) as Array<{ id: string }>;
  for (const t of threadIds) {
    db.prepare(`DELETE FROM message WHERE thread_id = ?`).run(t.id);
  }
  db.prepare(`DELETE FROM thread WHERE project_id = ?`).run(id);

  const unitIds = units.map(u => u.id);
  for (const uid of unitIds) {
    const taskIds = db.prepare(`SELECT id FROM task WHERE unit_id = ?`).all(uid) as Array<{ id: string }>;
    for (const t of taskIds) {
      db.prepare(`DELETE FROM task_event WHERE task_id = ?`).run(t.id);
      db.prepare(`DELETE FROM permission_req WHERE task_id = ?`).run(t.id);
    }
    db.prepare(`DELETE FROM task WHERE unit_id = ?`).run(uid);
    db.prepare(`DELETE FROM session WHERE unit_id = ?`).run(uid);
    db.prepare(`DELETE FROM permission_rule WHERE unit_id = ?`).run(uid);
  }
  db.prepare(`DELETE FROM unit WHERE project_id = ?`).run(id);
  db.prepare(`DELETE FROM shared_history WHERE project_id = ?`).run(id);
  db.prepare(`DELETE FROM project WHERE id = ?`).run(id);
}

export async function deleteUnit(unitId: string): Promise<void> {
  await cleanupUnit(unitId);
  const db = getDb();
  db.prepare(`DELETE FROM unit WHERE id = ?`).run(unitId);
}

/** Cancel running tasks, clear queue, stop sessions for a unit. */
async function cleanupUnit(unitId: string): Promise<void> {
  const db = getDb();

  // Find all non-terminal tasks for this unit
  const tasks = db.prepare(
    `SELECT id, session_id FROM task WHERE unit_id = ? AND status IN ('queued','preparing','running','waiting')`,
  ).all(unitId) as Array<{ id: string; session_id: string | null }>;

  for (const task of tasks) {
    try { cancelTask(task.id); } catch { /* already terminal */ }
  }

  // Stop any live sessions for this unit
  const sessions = db.prepare(
    `SELECT id FROM session WHERE unit_id = ? AND state = 'live'`,
  ).all(unitId) as Array<{ id: string }>;

  for (const sess of sessions) {
    await sessionManager.stop(sess.id);
  }

  // Reset unit status
  db.prepare(`UPDATE unit SET status = 'idle' WHERE id = ?`).run(unitId);
}

export function scanUnits(projectId: string): UnitCandidate[] {
  const db = getDb();
  const row = db.prepare(`SELECT root_path FROM project WHERE id = ?`).get(projectId);
  if (!row) throw new Error(`Project not found: ${projectId}`);
  return scanUnitsFromDir(row['root_path'] as string);
}

export function confirmUnits(projectId: string, units: Array<{ name: string; path: string; kind: string; stack?: string | null }>): Unit[] {
  const db = getDb();
  const inserted: Unit[] = [];

  for (const u of units) {
    const id = randomUUID();
    const normalizedPath = normalizePath(u.path);
    db.prepare(
      `INSERT INTO unit (id, project_id, name, path, kind, stack) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, projectId, u.name, normalizedPath, u.kind, u.stack ?? null);

    const row = db.prepare(`SELECT * FROM unit WHERE id = ?`).get(id);
    if (row) inserted.push(rowToUnit(row));
  }

  return inserted;
}

export function addGitExclude(unitPath: string): void {
  const excludePath = path.join(unitPath, '.git', 'info', 'exclude');
  if (!fs.existsSync(excludePath)) return;

  const content = fs.readFileSync(excludePath, 'utf-8');
  if (content.includes('.aioffice/')) return;

  fs.appendFileSync(excludePath, '\n# ai-office\n.aioffice/\n', 'utf-8');
}

export function getUnit(id: string): Unit | undefined {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM unit WHERE id = ?`).get(id);
  if (!row) return undefined;
  return rowToUnit(row);
}

export function listUnits(projectId: string): Unit[] {
  const db = getDb();
  return db.prepare(`SELECT * FROM unit WHERE project_id = ? ORDER BY created_at ASC`).all(projectId).map(rowToUnit);
}

export function createRoleAgent(projectId: string, role: string, name?: string): Unit {
  const db = getDb();
  const project = getProject(projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);

  const id = randomUUID();
  const agentName = name ?? roleDefaults[role]?.name ?? role;

  db.prepare(
    `INSERT INTO unit (id, project_id, name, path, kind, role) VALUES (?, ?, ?, ?, 'role', ?)`,
  ).run(id, projectId, agentName, project.rootPath, role);

  const row = db.prepare(`SELECT * FROM unit WHERE id = ?`).get(id);
  return rowToUnit(row!);
}

/** Preset role definitions */
const roleDefaults: Record<string, { name: string }> = {
  planner:  { name: '기획' },
  tester:   { name: '테스터' },
  reviewer: { name: '리뷰어' },
};

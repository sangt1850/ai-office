import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/index.js';
import { normalizePath } from '../platform/index.js';
import { scanUnitsFromDir, type UnitCandidate } from './unit-scanner.js';
import type { Project, Unit } from '@ai-office/shared';

function rowToProject(row: Record<string, unknown>): Project {
  return {
    id: row['id'] as string,
    name: row['name'] as string,
    rootPath: row['root_path'] as string,
    accountId: (row['account_id'] as string | null) ?? null,
    harnessMode: row['harness_mode'] === 'team' ? 'team' : 'personal',
    statusHook: Number(row['status_hook'] ?? 0) === 1,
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

export interface CreateProjectOptions {
  accountId?: string;
  harnessMode?: 'personal' | 'team';
}

export function createProject(rootPath: string, name?: string, opts: CreateProjectOptions = {}): string {
  const db = getDb();
  const id = randomUUID();
  const resolvedPath = normalizePath(rootPath);
  const derivedName = name ?? path.basename(resolvedPath);

  db.prepare(
    `INSERT INTO project (id, name, root_path, account_id, harness_mode) VALUES (?, ?, ?, ?, ?)`
  ).run(id, derivedName, resolvedPath, opts.accountId ?? null, opts.harnessMode ?? 'personal');

  return id;
}

export function updateProject(
  id: string,
  patch: { name?: string; accountId?: string | null; harnessMode?: 'personal' | 'team'; statusHook?: boolean },
): Project | undefined {
  const db = getDb();
  if (patch.name !== undefined) db.prepare(`UPDATE project SET name = ? WHERE id = ?`).run(patch.name, id);
  if (patch.accountId !== undefined) db.prepare(`UPDATE project SET account_id = ? WHERE id = ?`).run(patch.accountId, id);
  if (patch.harnessMode !== undefined) db.prepare(`UPDATE project SET harness_mode = ? WHERE id = ?`).run(patch.harnessMode, id);
  if (patch.statusHook !== undefined) db.prepare(`UPDATE project SET status_hook = ? WHERE id = ?`).run(patch.statusHook ? 1 : 0, id);
  return getProject(id);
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
  db.prepare(`DELETE FROM hook_event WHERE project_id = ?`).run(id);
  db.prepare(`DELETE FROM ratchet_candidate WHERE project_id = ?`).run(id);
  db.prepare(`DELETE FROM unit WHERE project_id = ?`).run(id);
  db.prepare(`DELETE FROM project WHERE id = ?`).run(id);
}

export async function deleteUnit(unitId: string): Promise<void> {
  await cleanupUnit(unitId);
  const db = getDb();
  db.prepare(`DELETE FROM unit WHERE id = ?`).run(unitId);
}

/** Reset unit status on cleanup. */
async function cleanupUnit(unitId: string): Promise<void> {
  const db = getDb();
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

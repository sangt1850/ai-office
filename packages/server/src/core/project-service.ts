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

export function deleteProject(id: string): void {
  const db = getDb();
  // Archive instead of hard delete to preserve history
  db.prepare(`UPDATE project SET archived_at = datetime('now') WHERE id = ?`).run(id);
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

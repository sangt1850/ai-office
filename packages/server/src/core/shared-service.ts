/**
 * shared-service.ts
 * Manages shared.md — the cross-unit knowledge base for a project.
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getDb } from '../db/index.js';
import { getProject } from './project-service.js';

const DEFAULT_SECTIONS = ['API 계약', '포트', '결정사항', '용어'];

/** Returns the path to <project.rootPath>/.aioffice/shared.md */
export function getSharedPath(projectId: string): string {
  const project = getProject(projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);
  return path.join(project.rootPath, '.aioffice', 'shared.md');
}

/** Ensure the shared.md file exists with section headers. */
function ensureSharedFile(sharedPath: string): void {
  const dir = path.dirname(sharedPath);
  fs.mkdirSync(dir, { recursive: true });

  if (!fs.existsSync(sharedPath)) {
    const initial = DEFAULT_SECTIONS.map(s => `## ${s}\n\n`).join('\n');
    fs.writeFileSync(sharedPath, initial, 'utf-8');
  }
}

/**
 * Read shared.md, optionally filtering to a specific section.
 * Returns the full file content if no section given,
 * or just the section block (header + content) if section given.
 */
export function readShared(projectId: string, section?: string): string {
  const sharedPath = getSharedPath(projectId);
  ensureSharedFile(sharedPath);

  const content = fs.readFileSync(sharedPath, 'utf-8');

  if (!section) return content;

  // Extract the specified section block
  const escapedSection = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sectionRegex = new RegExp(
    `(## ${escapedSection}[\\s\\S]*?)(?=\\n## |$)`,
    'i',
  );
  const match = sectionRegex.exec(content);
  return match ? match[1]!.trim() : `## ${section}\n\n(없음)`;
}

/**
 * Write to shared.md section.
 * mode 'replace' overwrites the section content.
 * mode 'append' appends to the section content.
 * Records history in DB.
 */
export function writeShared(
  projectId: string,
  section: string,
  text: string,
  mode: 'replace' | 'append',
  by: string,
): void {
  const sharedPath = getSharedPath(projectId);
  ensureSharedFile(sharedPath);

  const content = fs.readFileSync(sharedPath, 'utf-8');
  const beforeText = content;

  const escapedSection = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sectionHeaderRegex = new RegExp(`## ${escapedSection}`, 'i');

  let afterText: string;

  if (sectionHeaderRegex.test(content)) {
    // Section exists
    if (mode === 'replace') {
      // Replace everything between this header and the next ## or EOF
      const replaceRegex = new RegExp(
        `(## ${escapedSection}[^\\n]*\\n)([\\s\\S]*?)(?=\\n## |$)`,
        'i',
      );
      afterText = content.replace(replaceRegex, `$1\n${text}\n`);
    } else {
      // Append: find section end, insert text before next header
      const appendRegex = new RegExp(
        `(## ${escapedSection}[^\\n]*\\n[\\s\\S]*?)(?=\\n## |$)`,
        'i',
      );
      afterText = content.replace(appendRegex, `$1\n${text}\n`);
    }
  } else {
    // Section doesn't exist — append new section at end
    afterText = content.trimEnd() + `\n\n## ${section}\n\n${text}\n`;
  }

  fs.writeFileSync(sharedPath, afterText, 'utf-8');

  // Record in DB
  const db = getDb();
  db.prepare(
    `INSERT INTO shared_history (id, project_id, section, before_text, after_text, by_whom)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(randomUUID(), projectId, section, beforeText, afterText, by);
}

/** List recent shared history for a project. */
export function listSharedHistory(
  projectId: string,
  limit = 20,
): Array<{ id: string; section: string; byWhom: string; at: string }> {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, section, by_whom, at FROM shared_history
       WHERE project_id = ? ORDER BY at DESC LIMIT ?`,
    )
    .all(projectId, limit)
    .map((r) => ({
      id: r['id'] as string,
      section: r['section'] as string,
      byWhom: r['by_whom'] as string,
      at: r['at'] as string,
    }));
}

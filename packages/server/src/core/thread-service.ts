import { randomUUID } from 'node:crypto';
import { getDb } from '../db/index.js';
import type { Thread, Message } from '@ai-office/shared';

function rowToThread(row: Record<string, unknown>): Thread {
  return {
    id: row['id'] as string,
    projectId: row['project_id'] as string,
    title: row['title'] as string,
    focus: row['focus'] as string,
    orchSessionId: (row['orch_session_id'] as string | null) ?? null,
    createdAt: row['created_at'] as string,
    lastAt: row['last_at'] as string,
  };
}

function rowToMessage(row: Record<string, unknown>): Message {
  let refs: unknown = null;
  if (row['refs']) {
    try { refs = JSON.parse(row['refs'] as string); } catch { refs = row['refs']; }
  }
  return {
    id: row['id'] as string,
    threadId: row['thread_id'] as string,
    role: row['role'] as Message['role'],
    content: row['content'] as string,
    refs,
    at: row['at'] as string,
  };
}

export function createThread(projectId: string, title?: string, focus?: string): Thread {
  const db = getDb();
  const id = randomUUID();
  const resolvedTitle = title ?? '새 대화';
  const resolvedFocus = focus ?? 'all';

  db.prepare(
    `INSERT INTO thread (id, project_id, title, focus) VALUES (?, ?, ?, ?)`
  ).run(id, projectId, resolvedTitle, resolvedFocus);

  const row = db.prepare(`SELECT * FROM thread WHERE id = ?`).get(id);
  return rowToThread(row!);
}

export function getThread(id: string): Thread | undefined {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM thread WHERE id = ?`).get(id);
  if (!row) return undefined;
  return rowToThread(row);
}

export function listThreads(projectId: string): Thread[] {
  const db = getDb();
  return db.prepare(
    `SELECT * FROM thread WHERE project_id = ? ORDER BY last_at DESC`
  ).all(projectId).map(rowToThread);
}

export function updateThread(id: string, updates: { title?: string; focus?: string }): Thread | undefined {
  const db = getDb();
  const fields: string[] = [];
  const values: unknown[] = [];

  if (updates.title !== undefined) {
    fields.push('title = ?');
    values.push(updates.title);
  }
  if (updates.focus !== undefined) {
    fields.push('focus = ?');
    values.push(updates.focus);
  }

  if (fields.length === 0) return getThread(id);

  values.push(id);
  db.prepare(`UPDATE thread SET ${fields.join(', ')} WHERE id = ?`).run(...values);

  const row = db.prepare(`SELECT * FROM thread WHERE id = ?`).get(id);
  if (!row) return undefined;
  return rowToThread(row);
}

export function deleteThread(id: string): void {
  const db = getDb();
  db.prepare(`DELETE FROM thread WHERE id = ?`).run(id);
}

export function addMessage(
  threadId: string,
  role: Message['role'],
  content: string,
  refs?: unknown,
): Message {
  const db = getDb();
  const id = randomUUID();
  const refsJson = refs !== undefined && refs !== null ? JSON.stringify(refs) : null;

  db.prepare(
    `INSERT INTO message (id, thread_id, role, content, refs) VALUES (?, ?, ?, ?, ?)`
  ).run(id, threadId, role, content, refsJson);

  // Update thread last_at
  db.prepare(`UPDATE thread SET last_at = datetime('now') WHERE id = ?`).run(threadId);

  const row = db.prepare(`SELECT * FROM message WHERE id = ?`).get(id);
  return rowToMessage(row!);
}

export function getMessages(
  threadId: string,
  cursor?: string,
  limit = 50,
): { messages: Message[]; nextCursor: string | null } {
  const db = getDb();
  let rows: Record<string, unknown>[];

  if (cursor) {
    rows = db.prepare(
      `SELECT * FROM message WHERE thread_id = ? AND at < ? ORDER BY at DESC LIMIT ?`
    ).all(threadId, cursor, limit);
  } else {
    rows = db.prepare(
      `SELECT * FROM message WHERE thread_id = ? ORDER BY at DESC LIMIT ?`
    ).all(threadId, limit);
  }

  const messages = rows.map(rowToMessage);
  const nextCursor = rows.length === limit ? (rows[rows.length - 1]!['at'] as string) : null;
  return { messages, nextCursor };
}

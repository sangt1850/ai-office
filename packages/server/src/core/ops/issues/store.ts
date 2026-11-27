/**
 * Issue storage: group parsed errors by fingerprint, keep a few masked samples,
 * reopen resolved issues that come back (Sentry-style regression).
 */
import { getDb } from '../../../db/index.js';
import { eventBus } from '../../../event-bus.js';
import type { IssueKind, ParsedIssue } from './parse.js';

export type IssueStatus = 'open' | 'resolved' | 'ignored';

export interface Issue {
  id: number;
  projectId: string;
  kind: IssueKind;
  fingerprint: string;
  title: string;
  culprit: string | null;
  status: IssueStatus;
  count: number;
  firstSeen: number;
  lastSeen: number;
  regressed: boolean;
  resolvedAt: number | null;
  lastSource: string | null;
}

export interface IssueEvent { id: number; at: number; source: string | null; text: string; sql: string | null }

const SAMPLES_PER_ISSUE = 20;

function rowToIssue(r: Record<string, unknown>): Issue {
  return {
    id: Number(r['id']), projectId: String(r['project_id']), kind: String(r['kind']) as IssueKind, fingerprint: String(r['fingerprint']),
    title: String(r['title']), culprit: r['culprit'] === null ? null : String(r['culprit']), status: String(r['status']) as IssueStatus,
    count: Number(r['count']), firstSeen: Number(r['first_seen']), lastSeen: Number(r['last_seen']), regressed: Number(r['regressed']) === 1,
    resolvedAt: r['resolved_at'] === null ? null : Number(r['resolved_at']), lastSource: r['last_source'] === null ? null : String(r['last_source']),
  };
}

let pendingBroadcast: NodeJS.Timeout | null = null;
function changed(): void {
  if (pendingBroadcast) return;
  pendingBroadcast = setTimeout(() => {
    pendingBroadcast = null;
    eventBus.emit('ws:broadcast', { type: 'ops.issues' });
  }, 500);
  pendingBroadcast.unref();
}

/** Record one occurrence. Returns what happened so callers can notify. */
export function ingest(projectId: string, p: ParsedIssue, source: string): { issue: Issue; event: 'new' | 'regressed' | 'repeat' } {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM issue WHERE project_id = ? AND fingerprint = ?').get(projectId, p.fingerprint);
  let kind: 'new' | 'regressed' | 'repeat' = 'repeat';
  let id: number;
  if (!existing) {
    const r = db.prepare(
      `INSERT INTO issue (project_id, kind, fingerprint, title, culprit, count, first_seen, last_seen, last_source) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(projectId, p.kind, p.fingerprint, p.title, p.culprit, p.at, p.at, source);
    id = Number(r.lastInsertRowid);
    kind = 'new';
  } else {
    id = Number(existing['id']);
    const wasResolved = existing['status'] === 'resolved';
    const resolvedAt = existing['resolved_at'] === null ? 0 : Number(existing['resolved_at']);
    // Only a newer occurrence reopens (re-reading old lines must not)
    const reopen = wasResolved && p.at > resolvedAt;
    db.prepare(
      `UPDATE issue SET count = count + 1, last_seen = MAX(last_seen, ?), title = ?, culprit = COALESCE(?, culprit), last_source = ?,
         status = CASE WHEN ? THEN 'open' ELSE status END, regressed = CASE WHEN ? THEN 1 ELSE regressed END WHERE id = ?`,
    ).run(p.at, p.title, p.culprit, source, reopen ? 1 : 0, reopen ? 1 : 0, id);
    if (reopen) kind = 'regressed';
  }
  db.prepare('INSERT INTO issue_event (issue_id, at, source, text, sql) VALUES (?, ?, ?, ?, ?)').run(id, p.at, source, p.text, p.sql);
  db.prepare(
    `DELETE FROM issue_event WHERE issue_id = ? AND id NOT IN (SELECT id FROM issue_event WHERE issue_id = ? ORDER BY id DESC LIMIT ?)`,
  ).run(id, id, SAMPLES_PER_ISSUE);
  changed();
  const issue = getIssue(id)!;
  if (kind !== 'repeat' && issue.status !== 'ignored') {
    eventBus.emit('ws:broadcast', { type: 'ops.issue.new', event: kind, issue: { id: issue.id, projectId, title: issue.title, kind: issue.kind } });
  }
  return { issue, event: kind };
}

export function getIssue(id: number): Issue | null {
  const r = getDb().prepare('SELECT * FROM issue WHERE id = ?').get(id);
  return r ? rowToIssue(r) : null;
}

export function listIssues(f: { projectId?: string; kind?: IssueKind; status?: IssueStatus; q?: string; limit?: number } = {}): Issue[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.projectId) { where.push('project_id = ?'); args.push(f.projectId); }
  if (f.kind) { where.push('kind = ?'); args.push(f.kind); }
  if (f.status) { where.push('status = ?'); args.push(f.status); }
  if (f.q) { where.push('(title LIKE ? OR culprit LIKE ?)'); args.push(`%${f.q}%`, `%${f.q}%`); }
  const sql = `SELECT * FROM issue ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY last_seen DESC LIMIT ?`;
  return getDb().prepare(sql).all(...args, f.limit ?? 300).map(rowToIssue);
}

export function issueEvents(id: number): IssueEvent[] {
  return getDb().prepare('SELECT * FROM issue_event WHERE issue_id = ? ORDER BY id DESC').all(id).map((r) => ({
    id: Number(r['id']), at: Number(r['at']), source: r['source'] === null ? null : String(r['source']),
    text: String(r['text']), sql: r['sql'] === null ? null : String(r['sql']),
  }));
}

/** Occurrences per hour for the last 24 h, from stored samples (approximate past 20 samples). */
export function hourlyCounts(id: number): number[] {
  const now = Date.now();
  const buckets = new Array<number>(24).fill(0);
  for (const e of issueEvents(id)) {
    const h = Math.floor((now - e.at) / 3600_000);
    if (h >= 0 && h < 24) buckets[23 - h]! += 1;
  }
  return buckets;
}

export function setStatus(id: number, status: IssueStatus): Issue | null {
  const db = getDb();
  if (!getIssue(id)) return null;
  db.prepare(`UPDATE issue SET status = ?, regressed = CASE WHEN ? = 'open' THEN regressed ELSE 0 END, resolved_at = CASE WHEN ? = 'resolved' THEN ? ELSE resolved_at END WHERE id = ?`)
    .run(status, status, status, Date.now(), id);
  changed();
  return getIssue(id);
}

export function deleteProjectIssues(projectId: string): void {
  const db = getDb();
  db.prepare('DELETE FROM issue_event WHERE issue_id IN (SELECT id FROM issue WHERE project_id = ?)').run(projectId);
  db.prepare('DELETE FROM issue WHERE project_id = ?').run(projectId);
}

export function pruneEvents(days = 30): void {
  getDb().prepare('DELETE FROM issue_event WHERE at < ?').run(Date.now() - days * 86400_000);
}

export function summaryByProject(): Record<string, { open: number; new24h: number; regressed: number }> {
  const out: Record<string, { open: number; new24h: number; regressed: number }> = {};
  const since = Date.now() - 86400_000;
  for (const r of getDb().prepare(
    `SELECT project_id, SUM(status = 'open') AS open, SUM(status = 'open' AND first_seen >= ?) AS new24h, SUM(status = 'open' AND regressed = 1) AS regressed FROM issue GROUP BY project_id`,
  ).all(since)) {
    out[String(r['project_id'])] = { open: Number(r['open'] ?? 0), new24h: Number(r['new24h'] ?? 0), regressed: Number(r['regressed'] ?? 0) };
  }
  return out;
}

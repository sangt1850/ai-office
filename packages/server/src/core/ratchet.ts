/**
 * Ratchet: turn repeated mistakes into harness changes the user approves.
 * signal (transcripts + hook events) → candidate (classified, with a prescription)
 * → draft (rule line inserted into the current file, or a library hook toggle)
 * → user approves through the normal write path (or asks Claude in a terminal) → applied.
 * Rejected fingerprints are never proposed again.
 *
 * Precision first (2026-12-10, real use: 53 of 54 automatic proposals were rejected as noise):
 * only signals with a clear fix become open proposals (failing hooks, health findings, scenes the user
 * marked in the run log). Heuristic signals (repeated tool errors and denials, corrections, gate and
 * guard blocks) are stored as `pattern`: listed without a badge, turned into a proposal on request.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { getProject, listProjects } from './project-service.js';
import { projectConfigDir } from './session-service.js';
import { listTranscripts, transcriptDir } from '../claude/transcript.js';
import { parseTranscript, type TimelineItem } from '../claude/transcript-reader.js';
import { readText, hashText } from './harness/files.js';
import { previewLibraryToggle, libraryStatus } from './hook-library.js';
import { verdict as dangerVerdict } from './danger.js';
import { callModel } from './harness/assist.js';
import { eventBus } from '../event-bus.js';

export type Signal = 'repeat-error' | 'repeat-denial' | 'correction' | 'gate' | 'guard' | 'health' | 'hook-error' | 'manual';
export type Status = 'open' | 'applied' | 'rejected' | 'pattern';
/** Signals that become open proposals by themselves; the rest are stored as patterns. */
export const PRECISE_SIGNALS: ReadonlySet<Signal> = new Set<Signal>(['hook-error', 'health', 'manual']);
export type Category = 'unknown' | 'violated' | 'unaware' | 'invisible';
/** rule: insert a line, hook: enable a library hook, delete: remove the file, edit: free edit (draft starts as the current file) */
/** unhook: remove a failing hook from a settings file (its hook key is kept in `rule`, see hookKeyFor) */
export type Action = 'rule' | 'hook' | 'delete' | 'edit' | 'unhook';

export const CATEGORY_LABEL: Record<Category, string> = {
  unknown: '몰라서 틀림',
  violated: '알면서 어김',
  unaware: '틀린 걸 몰랐음',
  invisible: '볼 수 없었음',
};

export interface Evidence { sessionId: string | null; at: string | null; text: string; toolUseId?: string | null }

export interface Candidate {
  id: number;
  projectId: string;
  projectName: string;
  fingerprint: string;
  signal: Signal;
  category: Category;
  title: string;
  prescription: string;
  action: Action;
  targetKey: string;
  rule: string | null;
  hookId: string | null;
  customDraft: string | null;
  evidence: Evidence[];
  occurrences: number;
  status: Status;
  rejectReason: string | null;
  changeId: number | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Signal detection
// ---------------------------------------------------------------------------

/**
 * Prompt prefixes that look like a correction. Questions ("왜 …") are not corrections.
 * "아니/아냐" are left out on purpose: they open too many ordinary prompts and flooded the proposals.
 */
export const CORRECTION = /^(그거\s*말고|하지\s*마|하지마|멈춰|다시\s*해|틀렸|no[,.\s]|nope|don't|do not|stop\b|wrong)/i;

interface RawSignal { signal: Signal; key: string; evidence: Evidence; detail: string }

function cmdKey(text: string): string {
  // "Bash npm install --x" → "Bash npm install"; "Bash cd /x && pnpm test" → "Bash pnpm test"
  const parts = text.trim().replace(/^(\S+)\s+(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*)+/, '$1 ').split(/\s+/);
  return parts.slice(0, 3).join(' ');
}

/**
 * Tool errors that say nothing about the project: the user said no, a permission or classifier
 * refused, the tool was misused (old_string not found…), or the command was only a `cd`.
 */
export function noiseError(text: string, result: string): boolean {
  if (/doesn't want to proceed|was denied|denied by|rejected|classifier|interrupted|<tool_use_error>|no task found/i.test(result)) return true;
  const cmd = text.trim().replace(/^\S+\s+/, '');
  return /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*;?\s*$/.test(cmd);
}

/**
 * A correction only counts when Claude acted on it before the next prompt (used a tool: read a file,
 * searched, ran a command). Its evidence keeps what happened after, so the rule can state the right fact.
 */
interface PendingCorrection { signal: RawSignal; base: string; tools: string[]; lastText: string | null }

function closeCorrection(out: RawSignal[], p: PendingCorrection | null): void {
  if (!p) return;
  if (p.tools.length === 0) { out.splice(out.indexOf(p.signal), 1); return; }
  const tools = p.tools.slice(0, 3).join('; ') + (p.tools.length > 3 ? ` 외 ${p.tools.length - 3}개` : '');
  p.signal.evidence.text = `${p.base} → 이후: ${tools}${p.lastText ? ` → 결론: ${p.lastText.slice(0, 160)}` : ''}`;
}

export function signalsFromTimeline(sessionId: string, timeline: TimelineItem[]): RawSignal[] {
  const out: RawSignal[] = [];
  let lastAction: TimelineItem | null = null;
  let pending: PendingCorrection | null = null;
  for (const i of timeline) {
    if (pending && i.kind === 'tool' && !i.subagent) pending.tools.push(i.text.slice(0, 100));
    if (pending && i.kind === 'text') pending.lastText = i.text.replace(/\s+/g, ' ').trim();
    if (i.kind === 'prompt') { closeCorrection(out, pending); pending = null; }
    if (i.kind === 'tool') {
      if (i.denial === 'permission-rule') {
        out.push({ signal: 'repeat-denial', key: cmdKey(i.text), evidence: { sessionId, at: i.at, text: i.text, toolUseId: i.toolUseId }, detail: i.denial });
      } else if (i.isError && !noiseError(i.text, i.result ?? '')) {
        out.push({ signal: 'repeat-error', key: cmdKey(i.text), evidence: { sessionId, at: i.at, text: `${i.text} → ${(i.result ?? '').split('\n')[0]}`, toolUseId: i.toolUseId }, detail: (i.result ?? '').split('\n')[0] ?? '' });
      }
      lastAction = i;
    } else if (i.kind === 'text') {
      lastAction = i;
    } else if (i.kind === 'prompt' && CORRECTION.test(i.text.trim())) {
      const base = `사용자: ${i.text}${lastAction ? ` (직전: ${lastAction.text.slice(0, 120)})` : ''}`;
      const signal: RawSignal = { signal: 'correction', key: i.text.trim().slice(0, 40), evidence: { sessionId, at: i.at, text: base }, detail: i.text };
      out.push(signal);
      pending = { signal, base, tools: [], lastText: null };
    } else if (i.kind === 'gate') {
      out.push({ signal: 'gate', key: 'stop-blocked', evidence: { sessionId, at: i.at, text: 'Stop 훅이 종료를 막음 (검사 실패)' }, detail: '' });
    } else if (i.kind === 'hook_error' && i.command) {
      out.push({ signal: 'hook-error', key: hookKeyFor(i.command), evidence: { sessionId, at: i.at, text: i.text }, detail: i.text.replace(/^[^:]*:\s*/, '') });
    }
  }
  closeCorrection(out, pending);
  return out;
}

interface Draft {
  category: Category;
  title: string;
  prescription: string;
  action: Action;
  targetKey: string;
  rule: string | null;
  hookId: string | null;
}

function memoryTarget(root: string, mode: 'personal' | 'team'): string {
  if (fs.existsSync(path.join(root, 'CLAUDE.md'))) return 'project:CLAUDE.md';
  if (fs.existsSync(path.join(root, 'CLAUDE.local.md'))) return 'project:CLAUDE.local.md';
  return mode === 'personal' ? 'project:CLAUDE.local.md' : 'project:CLAUDE.md';
}

/** Rule-based first draft (the model can rewrite it later). */
export function defaultDraft(sig: Signal, key: string, detail: string, ctx: { root: string; mode: 'personal' | 'team'; installedHooks: Set<string> }): Draft {
  const target = memoryTarget(ctx.root, ctx.mode);
  const pnpm = fs.existsSync(path.join(ctx.root, 'pnpm-lock.yaml'));
  const yarn = fs.existsSync(path.join(ctx.root, 'yarn.lock'));
  const cmd = key.replace(/^Bash\s+/, '');
  if (sig === 'repeat-error') {
    if (/^(npm|yarn|pnpm)\b/.test(cmd) && (pnpm || yarn)) {
      const pm = pnpm ? 'pnpm' : 'yarn';
      return { category: 'unknown', title: `${cmd.split(' ')[0]} 사용으로 실패 반복`, prescription: 'CLAUDE.md에 패키지 매니저 규칙 한 줄', action: 'rule', targetKey: target, rule: `패키지 매니저는 ${pm}만 사용한다 (${['npm', 'yarn', 'pnpm'].filter((x) => x !== pm).join(', ')} 금지)`, hookId: null };
    }
    return { category: 'unknown', title: `\`${cmd}\` 실패 반복`, prescription: 'CLAUDE.md에 올바른 방법을 한 줄로', action: 'rule', targetKey: target, rule: `\`${cmd}\`는 실패한다(${detail.slice(0, 80)}). 대신 (올바른 방법을 적어 주세요)`, hookId: null };
  }
  if (sig === 'repeat-denial') {
    if (dangerVerdict(cmd) && !ctx.installedHooks.has('guard-dangerous')) {
      return { category: 'violated', title: `\`${cmd}\` 시도가 반복해서 거부됨`, prescription: '라이브러리 훅 "위험 명령 차단" 켜기', action: 'hook', targetKey: 'project:.claude/settings.local.json', rule: null, hookId: 'guard-dangerous' };
    }
    return { category: 'violated', title: `\`${cmd}\` 시도가 반복해서 거부됨`, prescription: 'CLAUDE.md에 하지 말 것을 한 줄로', action: 'rule', targetKey: target, rule: `\`${cmd}\`는 실행하지 않는다 (권한 규칙으로 막혀 있음)`, hookId: null };
  }
  if (sig === 'gate') {
    return { category: 'unaware', title: '끝내려다 검사 실패로 막힘', prescription: 'CLAUDE.md에 끝내기 전 검사 규칙 한 줄', action: 'rule', targetKey: target, rule: '끝내기 전에 테스트와 타입 검사를 직접 돌려 통과를 확인한다', hookId: null };
  }
  if (sig === 'guard') {
    return { category: 'unknown', title: `훅이 같은 시도를 반복해서 막음: ${detail.slice(0, 60)}`, prescription: 'CLAUDE.md에 하지 말 것을 한 줄로', action: 'rule', targetKey: target, rule: `${detail.slice(0, 80)} 같은 작업은 하지 않는다`, hookId: null };
  }
  // No rule can be derived without reading what was corrected: the user asks Claude to write it (no placeholder line)
  return { category: 'unknown', title: `사용자 정정: "${detail.slice(0, 50)}"`, prescription: '"Claude로 규칙 쓰기"를 눌러 정정 내용을 한 줄 규칙으로 만드세요', action: 'rule', targetKey: target, rule: null, hookId: null };
}

// ---------------------------------------------------------------------------
// Failing hooks
// ---------------------------------------------------------------------------

type HookGroups = Record<string, Array<{ matcher?: string; hooks?: Array<{ command?: string }> }>>;

function hooksOf(text: string): HookGroups | null {
  try {
    const d = JSON.parse(text) as { hooks?: unknown };
    return d && typeof d.hooks === 'object' && d.hooks && !Array.isArray(d.hooks) ? d.hooks as HookGroups : null;
  } catch { return null; }
}

/**
 * A failing hook is identified by its command, or by `script:<path>` when the script file is gone:
 * then every registration of that script (one per event, different arguments) is the same problem.
 */
export function hookKeyFor(command: string): string {
  const missing = missingHookScript(command);
  return missing ? `script:${missing}` : command;
}

function matchesHookKey(command: string | undefined, key: string): boolean {
  if (!command) return false;
  return key.startsWith('script:') ? command.includes(key.slice('script:'.length)) : command === key;
}

/** Does this settings text register the hook (command or script: key)? */
export function hasHookCommand(text: string, key: string): boolean {
  const hooks = hooksOf(text);
  if (!hooks) return false;
  return Object.values(hooks).some((groups) => Array.isArray(groups) && groups.some((g) => (g.hooks ?? []).some((h) => matchesHookKey(h.command, key))));
}

/** Remove every registration of the hook (command or script: key); empty groups and events go too. Other keys are kept. */
export function removeHookCommand(text: string, key: string): string {
  let data: Record<string, unknown>;
  try { data = JSON.parse(text) as Record<string, unknown>; } catch { return text; }
  const hooks = hooksOf(text);
  if (!hooks) return text;
  const next: HookGroups = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) { next[event] = groups; continue; }
    const kept = groups
      .map((g) => (Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h) => !matchesHookKey(h.command, key)) } : g))
      .filter((g) => !Array.isArray(g.hooks) || g.hooks.length > 0);
    if (kept.length) next[event] = kept;
  }
  const out: Record<string, unknown> = { ...data, hooks: next };
  if (Object.keys(next).length === 0) delete out['hooks'];
  return JSON.stringify(out, null, 2) + '\n';
}

/** `node "C:/x/hook.js" Stop` → C:/x/hook.js when that absolute script does not exist. */
export function missingHookScript(command: string): string | null {
  const m = /^\s*node(?:\.exe)?\s+"([^"]+)"|^\s*node(?:\.exe)?\s+(\S+)/.exec(command);
  const script = m ? (m[1] ?? m[2]) : null;
  if (!script || script.includes('$') || !path.isAbsolute(script)) return null;
  return fs.existsSync(script) ? null : script;
}

/** Settings files (most specific first) that register the hook. */
function hookCommandTarget(projectId: string, root: string, command: string): string | null {
  const files: Array<[string, string]> = [
    ['project:.claude/settings.local.json', path.join(root, '.claude', 'settings.local.json')],
    ['project:.claude/settings.json', path.join(root, '.claude', 'settings.json')],
    ['global:settings.json', path.join(projectConfigDir(projectId), 'settings.json')],
  ];
  for (const [key, abs] of files) {
    const t = readText(abs);
    if (t && hasHookCommand(t, command)) return key;
  }
  return null;
}

function hookErrorDraft(key: string, detail: string, targetKey: string): Draft {
  const missing = key.startsWith('script:') ? key.slice('script:'.length) : null;
  const command = key;
  const where = targetKey.startsWith('global:') ? '전역 설정' : targetKey.endsWith('settings.local.json') ? '개인 설정' : '팀 설정';
  const short = command.length > 70 ? command.slice(0, 70) + '…' : command;
  return {
    category: 'invisible',
    title: missing ? `훅 스크립트가 없어 매번 실패: ${missing}` : `훅이 반복해서 실패: ${short}`,
    prescription: missing ? `${where}에서 이 훅 삭제 (스크립트 파일이 없음)` : `${where}에서 이 훅 삭제 (고치려면 대화로 수정). 오류: ${detail.slice(0, 120)}`,
    action: 'unhook',
    targetKey,
    rule: key,
    hookId: null,
  };
}

function rowToCandidate(r: Record<string, unknown>, names: Map<string, string>): Candidate {
  return {
    id: Number(r['id']),
    projectId: r['project_id'] as string,
    projectName: names.get(r['project_id'] as string) ?? '',
    fingerprint: r['fingerprint'] as string,
    signal: r['signal'] as Signal,
    category: r['category'] as Category,
    title: r['title'] as string,
    prescription: r['prescription'] as string,
    action: r['action'] as Action,
    targetKey: r['target_key'] as string,
    rule: (r['rule'] as string | null) ?? null,
    hookId: (r['hook_id'] as string | null) ?? null,
    customDraft: (r['custom_draft'] as string | null) ?? null,
    evidence: JSON.parse(r['evidence_json'] as string) as Evidence[],
    occurrences: Number(r['occurrences']),
    status: r['status'] as Candidate['status'],
    rejectReason: (r['reject_reason'] as string | null) ?? null,
    changeId: r['change_id'] === null ? null : Number(r['change_id']),
    createdAt: r['created_at'] as string,
    updatedAt: r['updated_at'] as string,
  };
}

function names(): Map<string, string> {
  return new Map(listProjects().map((p) => [p.id, p.name]));
}

export function listCandidates(projectId?: string, status?: string): Candidate[] {
  const db = getDb();
  const where: string[] = [];
  const args: unknown[] = [];
  if (projectId) { where.push('project_id = ?'); args.push(projectId); }
  if (status) { where.push('status = ?'); args.push(status); }
  const rows = db.prepare(`SELECT * FROM ratchet_candidate ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'pattern' THEN 1 ELSE 2 END, occurrences DESC, id DESC`).all(...args);
  const n = names();
  return rows.map((r) => rowToCandidate(r, n));
}

export function getCandidate(id: number): Candidate {
  const r = getDb().prepare(`SELECT * FROM ratchet_candidate WHERE id = ?`).get(id);
  if (!r) throw Object.assign(new Error('Candidate not found'), { status: 404 });
  return rowToCandidate(r, names());
}

/** Open proposals per project (the badge). Patterns are not counted. */
export function openCounts(): Record<string, number> {
  const rows = getDb().prepare(`SELECT project_id, COUNT(*) AS n FROM ratchet_candidate WHERE status = 'open' GROUP BY project_id`).all();
  return Object.fromEntries(rows.map((r) => [r['project_id'] as string, Number(r['n'])]));
}

const MIN_REPEAT = 2;

/** Scan recent sessions and hook events of one project; upsert candidates. */
export async function scanProject(projectId: string, days = 7): Promise<{ created: number; updated: number; patterns: number }> {
  const p = getProject(projectId);
  if (!p) throw Object.assign(new Error('Project not found'), { status: 404 });
  const since = Date.now() - days * 86400_000;
  const raws: RawSignal[] = [];
  for (const t of listTranscripts(transcriptDir(projectConfigDir(projectId), p.rootPath))) {
    if (t.mtime.getTime() < since) continue;
    const { timeline } = await parseTranscript(t.file, { timelineLimit: 20000, keepDetail: '__none__' });
    raws.push(...signalsFromTimeline(t.sessionId, timeline));
  }
  for (const r of getDb().prepare(`SELECT detail, payload_json, at FROM hook_event WHERE project_id = ? AND event = 'LibraryHook' AND detail LIKE 'guard-%' AND at >= datetime('now', ?)`).all(projectId, `-${days} days`)) {
    let detail = '';
    try { detail = String((JSON.parse(r['payload_json'] as string) as { detail?: string }).detail ?? ''); } catch { /* ignore */ }
    const short = detail.replace(/^AI Office [^:]+:\s*/, '').split('(')[0]!.trim();
    raws.push({ signal: 'guard', key: `${r['detail']}:${short.slice(0, 40)}`, evidence: { sessionId: null, at: r['at'] as string, text: detail.slice(0, 200) }, detail: short });
  }

  // group
  const groups = new Map<string, RawSignal[]>();
  for (const s of raws) {
    const fp = `${s.signal}:${s.key}`;
    groups.set(fp, [...(groups.get(fp) ?? []), s]);
  }
  let installed = new Set<string>();
  try { installed = new Set(libraryStatus(projectId, p.rootPath).filter((h) => h.installed).map((h) => h.id)); } catch { /* invalid settings */ }
  const db = getDb();
  let created = 0;
  let updated = 0;
  let patterns = 0;
  for (const [fp, list] of groups) {
    const first = list[0]!;
    const needsRepeat = first.signal === 'repeat-error' || first.signal === 'repeat-denial' || first.signal === 'guard' || first.signal === 'hook-error';
    if (needsRepeat && list.length < MIN_REPEAT) continue;
    let hookTarget: string | null = null;
    if (first.signal === 'hook-error') {
      // Only hooks we can fix: still registered in a settings file (plugin hooks are skipped)
      hookTarget = hookCommandTarget(projectId, p.rootPath, first.key);
      if (!hookTarget) continue;
      // A global hook fails in every project: one proposal is enough
      if (hookTarget.startsWith('global:')) {
        const other = db.prepare(`SELECT id FROM ratchet_candidate WHERE fingerprint = ? AND project_id != ?`).get(fp, projectId);
        if (other) continue;
      }
    }
    const existing = db.prepare(`SELECT id, status, occurrences FROM ratchet_candidate WHERE project_id = ? AND fingerprint = ?`).get(projectId, fp);
    const evidence = JSON.stringify(list.slice(-5).map((s) => s.evidence));
    if (existing) {
      if ((existing['status'] === 'open' || existing['status'] === 'pattern') && Number(existing['occurrences']) !== list.length) {
        db.prepare(`UPDATE ratchet_candidate SET occurrences = ?, evidence_json = ?, updated_at = datetime('now') WHERE id = ?`).run(list.length, evidence, existing['id'] as number);
        updated++;
      }
      continue; // rejected/applied stay as they are: never re-proposed
    }
    const d = hookTarget
      ? hookErrorDraft(first.key, first.detail, hookTarget)
      : defaultDraft(first.signal, first.key, first.detail, { root: p.rootPath, mode: p.harnessMode, installedHooks: installed });
    const status: Status = PRECISE_SIGNALS.has(first.signal) ? 'open' : 'pattern';
    db.prepare(`INSERT INTO ratchet_candidate (project_id, fingerprint, signal, category, title, prescription, action, target_key, rule, hook_id, evidence_json, occurrences, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(projectId, fp, first.signal, d.category, d.title, d.prescription, d.action, d.targetKey, d.rule, d.hookId, evidence, list.length, status);
    if (status === 'open') created++; else patterns++;
  }
  return { created, updated, patterns };
}

/** Turn a pattern into an open proposal (the user asked for it). */
export function promote(id: number): Candidate {
  const c = getCandidate(id);
  if (c.status !== 'pattern') throw Object.assign(new Error('패턴만 제안으로 만들 수 있습니다'), { status: 409 });
  getDb().prepare(`UPDATE ratchet_candidate SET status = 'open', updated_at = datetime('now') WHERE id = ?`).run(id);
  return getCandidate(id);
}

/** A scene the user marked in the run log ("이 장면을 규칙으로"). */
export function proposeFromScene(input: { projectId: string; sessionId: string; at: string | null; text: string; toolUseId?: string | null; note?: string | null }): Candidate {
  const p = getProject(input.projectId);
  if (!p) throw Object.assign(new Error('Project not found'), { status: 404 });
  const fp = `manual:${input.sessionId}:${input.toolUseId ?? input.at ?? input.text.slice(0, 40)}`;
  const db = getDb();
  const existing = db.prepare(`SELECT id FROM ratchet_candidate WHERE project_id = ? AND fingerprint = ?`).get(input.projectId, fp);
  if (existing) return getCandidate(Number(existing['id']));
  const evidence: Evidence[] = [{ sessionId: input.sessionId, at: input.at, text: input.text.slice(0, 600), toolUseId: input.toolUseId ?? null }];
  if (input.note?.trim()) evidence.push({ sessionId: null, at: null, text: `사용자 메모: ${input.note.trim().slice(0, 300)}` });
  const short = input.text.replace(/\s+/g, ' ').slice(0, 60);
  const r = db.prepare(`INSERT INTO ratchet_candidate (project_id, fingerprint, signal, category, title, prescription, action, target_key, rule, evidence_json, occurrences, status) VALUES (?, ?, 'manual', 'unknown', ?, ?, 'rule', ?, NULL, ?, 1, 'open')`)
    .run(input.projectId, fp, `실행기록에서 고른 장면: ${short}`, '"Claude로 규칙 쓰기" 또는 "터미널에서 고치기"로 규칙을 만드세요', memoryTarget(p.rootPath, p.harnessMode), JSON.stringify(evidence));
  return getCandidate(Number(r.lastInsertRowid));
}

/** Create (or return) a proposal from a health finding. */
export function proposeFromHealth(input: { projectId: string; fingerprint: string; category: Category; title: string; prescription: string; action: Action; targetKey: string; rule?: string | null; evidence: Evidence[] }): Candidate {
  const db = getDb();
  const existing = db.prepare(`SELECT id FROM ratchet_candidate WHERE project_id = ? AND fingerprint = ?`).get(input.projectId, input.fingerprint);
  if (existing) return getCandidate(Number(existing['id']));
  const r = db.prepare(`INSERT INTO ratchet_candidate (project_id, fingerprint, signal, category, title, prescription, action, target_key, rule, evidence_json, occurrences) VALUES (?, ?, 'health', ?, ?, ?, ?, ?, ?, ?, 1)`)
    .run(input.projectId, input.fingerprint, input.category, input.title, input.prescription, input.action, input.targetKey, input.rule ?? null, JSON.stringify(input.evidence));
  return getCandidate(Number(r.lastInsertRowid));
}

const pendingScans = new Map<string, ReturnType<typeof setTimeout>>();
/** Background scan after a turn ends (debounced per project); badges update over WS when something changed. */
export function scheduleScan(projectId: string, delayMs = 15_000): void {
  const prev = pendingScans.get(projectId);
  if (prev) clearTimeout(prev);
  const t = setTimeout(() => {
    pendingScans.delete(projectId);
    scanProject(projectId)
      .then((r) => { if (r.created || r.updated) eventBus.emit('ws:broadcast', { type: 'ratchet.changed', counts: openCounts() }); })
      .catch((err) => console.error('[ratchet] background scan failed:', (err as Error).message));
  }, delayMs);
  t.unref(); // never keeps the process (or a test run) alive
  pendingScans.set(projectId, t);
}

export async function scanAll(days = 7): Promise<{ created: number; updated: number; patterns: number }> {
  let created = 0;
  let updated = 0;
  let patterns = 0;
  for (const p of listProjects()) {
    try {
      const r = await scanProject(p.id, days);
      created += r.created;
      updated += r.updated;
      patterns += r.patterns;
    } catch (err) {
      console.error('[ratchet] scan failed for', p.name, err);
    }
  }
  return { created, updated, patterns };
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

/** Insert "- rule" at the end of the "## 규칙"/"## Rules" section (or the end of the file). */
export function insertRuleLine(text: string, rule: string): string {
  const item = /^[-*]\s/.test(rule.trim()) ? rule.trim() : `- ${rule.trim()}`;
  if (!text.trim()) return `## 규칙\n${item}\n`;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const h = lines.findIndex((l) => /^#{1,6}\s+(규칙|rules?|conventions?)(?=\s|$)/i.test(l.trim()));
  if (h < 0) return [...lines, '', '## 규칙', item].join('\n') + '\n';
  const level = (/^(#+)/.exec(lines[h]!)?.[1] ?? '#').length;
  let end = lines.length;
  for (let i = h + 1; i < lines.length; i++) {
    const m = /^(#+)\s/.exec(lines[i]!);
    if (m && m[1]!.length <= level) { end = i; break; }
  }
  let at = end;
  while (at > h + 1 && !lines[at - 1]!.trim()) at--;
  lines.splice(at, 0, item);
  return lines.join('\n') + '\n';
}

export interface DraftView { key: string; before: string; after: string; hash: string; scope: 'team' | 'personal' | 'global'; deleteFile: boolean }

/** Current file + proposed content (recomputed from the live file unless the user edited the draft). */
export function draftFor(c: Candidate): DraftView {
  const p = getProject(c.projectId);
  if (!p) throw Object.assign(new Error('Project not found'), { status: 404 });
  if (c.action === 'hook' && c.hookId) {
    const pv = previewLibraryToggle(p.rootPath, c.hookId as Parameters<typeof previewLibraryToggle>[1], true, {});
    return { key: pv.key, before: pv.before, after: c.customDraft ?? pv.after, hash: pv.hash, scope: 'personal', deleteFile: false };
  }
  const global = c.targetKey.startsWith('global:');
  const rel = c.targetKey.replace(/^(project|global):/, '');
  const base = global ? projectConfigDir(c.projectId) : p.rootPath;
  const before = readText(path.join(base, ...rel.split('/'))) ?? '';
  const scope = global ? 'global' as const : rel === 'CLAUDE.local.md' || rel.endsWith('settings.local.json') ? 'personal' as const : 'team' as const;
  if (c.action === 'delete') return { key: c.targetKey, before, after: '', hash: hashText(before), scope, deleteFile: true };
  if (c.action === 'edit') return { key: c.targetKey, before, after: c.customDraft ?? before, hash: hashText(before), scope, deleteFile: false };
  if (c.action === 'unhook') return { key: c.targetKey, before, after: c.customDraft ?? removeHookCommand(before, c.rule ?? ''), hash: hashText(before), scope, deleteFile: false };
  const after = c.customDraft ?? (c.rule ? insertRuleLine(before, c.rule) : before);
  return { key: c.targetKey, before, after, hash: hashText(before), scope, deleteFile: false };
}

export function saveDraft(id: number, draft: string | null): Candidate {
  getDb().prepare(`UPDATE ratchet_candidate SET custom_draft = ?, updated_at = datetime('now') WHERE id = ?`).run(draft, id);
  return getCandidate(id);
}

export function reject(id: number, reason: string | null): Candidate {
  const c = getCandidate(id);
  if (c.status !== 'open' && c.status !== 'pattern') throw Object.assign(new Error('이미 처리된 제안입니다'), { status: 409 });
  getDb().prepare(`UPDATE ratchet_candidate SET status = 'rejected', reject_reason = ?, updated_at = datetime('now') WHERE id = ?`).run(reason, id);
  return getCandidate(id);
}

export function markApplied(id: number, changeId: number | null): Candidate {
  const c = getCandidate(id);
  if (c.status !== 'open' && c.status !== 'pattern') throw Object.assign(new Error('이미 처리된 제안입니다'), { status: 409 });
  getDb().prepare(`UPDATE ratchet_candidate SET status = 'applied', change_id = ?, updated_at = datetime('now') WHERE id = ?`).run(changeId, id);
  return getCandidate(id);
}

export const ClassifySchema = z.object({
  category: z.enum(['unknown', 'violated', 'unaware', 'invisible']),
  title: z.string().min(1).max(120),
  prescription: z.string().min(1).max(200),
  rule: z.string().min(1).max(300),
});

export function buildClassifyPrompt(c: Candidate, current: string): string {
  return [
    'RATCHET: Classify a repeated mistake of a coding agent (Claude Code) and write ONE harness rule line.',
    'Categories: unknown = it did not know a project fact (fix: one CLAUDE.md line), violated = it knew but broke a rule (fix: a hook),',
    'unaware = it did not notice it was wrong (fix: a test or check), invisible = it could not see something (fix: a tool or log path hint).',
    'Write title, prescription and rule in Korean. The rule is a single imperative line for CLAUDE.md, concrete and short, no leading dash.',
    'For a user correction, use what happened after it ("이후"/"결론") to state the right fact or where to find it (file path, command), not the mistake itself.',
    'Return ONLY JSON: {"category": "...", "title": "...", "prescription": "...", "rule": "..."}',
    '',
    `SIGNAL: ${c.signal} (seen ${c.occurrences} times)`,
    'EVIDENCE:',
    ...c.evidence.map((e) => `- ${e.text}`),
    '',
    '--- CURRENT CLAUDE.md ---',
    current || '(empty)',
  ].join('\n');
}

/** Ask the model to classify and rewrite the rule (rule-type candidates only). */
export async function classifyWithModel(id: number, model?: string): Promise<Candidate> {
  const c = getCandidate(id);
  const d = draftFor(c);
  const raw = await callModel(buildClassifyPrompt(c, c.action === 'rule' ? d.before : ''), { model, projectId: c.projectId });
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  let parsed: z.infer<typeof ClassifySchema> | null = null;
  if (start >= 0 && end > start) {
    try { const r = ClassifySchema.safeParse(JSON.parse(raw.slice(start, end + 1))); if (r.success) parsed = r.data; } catch { /* invalid */ }
  }
  if (!parsed) throw Object.assign(new Error('Claude 응답을 읽지 못했습니다. 다시 시도해 주세요.'), { status: 502 });
  const keepHook = c.action === 'hook';
  getDb().prepare(`UPDATE ratchet_candidate SET category = ?, title = ?, prescription = ?, rule = ?, custom_draft = NULL, updated_at = datetime('now') WHERE id = ?`)
    .run(parsed.category, parsed.title, keepHook ? c.prescription : parsed.prescription, keepHook ? c.rule : parsed.rule, id);
  return getCandidate(id);
}

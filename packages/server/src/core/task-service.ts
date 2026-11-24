import { randomUUID } from 'node:crypto';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/index.js';
import { sessionManager } from '../claude/index.js';
import { eventBus } from '../event-bus.js';
import { loadConfig, getDataDir } from '../config.js';
import type { Task, TaskStatus, TaskSource } from '@ai-office/shared';
import { getDiff, commitFiles, revertFiles, generateCommitMessage } from './git-service.js';
import { circuitBreaker } from './circuit-breaker.js';

// Lazy import to avoid circular dependency: task-service ↔ orchestrator-service
let _injectCompletion: ((threadId: string, taskId: string, summary: string) => void) | undefined;
function getInjectCompletion(): (threadId: string, taskId: string, summary: string) => void {
  if (!_injectCompletion) {
    // Dynamic require-style to avoid circular at module init time
    void import('./orchestrator-service.js').then((m) => {
      _injectCompletion = m.injectCompletion;
    });
  }
  return _injectCompletion ?? (() => { /* not yet loaded */ });
}

const execAsync = promisify(exec);

// Global queue state
const runningByUnit = new Map<string, number>(); // unitId → running count
let globalRunning = 0;

// Track active session per task
const taskSessions = new Map<string, string>(); // taskId → sessionId

function rowToTask(row: Record<string, unknown>): Task {
  return {
    id: row['id'] as string,
    threadId: row['thread_id'] as string,
    unitId: row['unit_id'] as string,
    sessionId: (row['session_id'] as string | null) ?? null,
    title: row['title'] as string,
    prompt: row['prompt'] as string,
    source: row['source'] as TaskSource,
    status: row['status'] as TaskStatus,
    waitReason: (row['wait_reason'] as string | null) ?? null,
    summary: (row['summary'] as string | null) ?? null,
    tokensIn: (row['tokens_in'] as number) ?? 0,
    tokensOut: (row['tokens_out'] as number) ?? 0,
    createdAt: row['created_at'] as string,
    startedAt: (row['started_at'] as string | null) ?? null,
    finishedAt: (row['finished_at'] as string | null) ?? null,
  };
}

function getNextSeq(): number {
  const db = getDb();
  const row = db.prepare(`SELECT COUNT(*) as cnt FROM task`).get();
  return ((row?.['cnt'] as number) ?? 0) + 1;
}

interface CreateTaskParams {
  threadId: string;
  unitId: string;
  prompt: string;
  source: TaskSource;
  title?: string;
}

export function createTask(
  paramsOrThreadId: string | CreateTaskParams,
  unitId?: string,
  prompt?: string,
  source?: TaskSource,
  title?: string,
): Task {
  // Support both positional and object-param call styles
  let threadId: string;
  let resolvedUnitId: string;
  let resolvedPrompt: string;
  let resolvedSource: TaskSource;
  let resolvedTitle: string | undefined;

  if (typeof paramsOrThreadId === 'object') {
    ({ threadId, unitId: resolvedUnitId, prompt: resolvedPrompt, source: resolvedSource, title: resolvedTitle } = paramsOrThreadId);
  } else {
    threadId = paramsOrThreadId;
    resolvedUnitId = unitId!;
    resolvedPrompt = prompt!;
    resolvedSource = source!;
    resolvedTitle = title;
  }

  const db = getDb();
  const id = `T-${getNextSeq()}`;
  const finalTitle = resolvedTitle ?? resolvedPrompt.slice(0, 80);

  db.prepare(
    `INSERT INTO task (id, thread_id, unit_id, prompt, source, title, status)
     VALUES (?, ?, ?, ?, ?, ?, 'queued')`
  ).run(id, threadId, resolvedUnitId, resolvedPrompt, resolvedSource, finalTitle);

  addTaskEvent(id, 'created', { threadId, unitId: resolvedUnitId, source: resolvedSource });
  eventBus.emit('task:created', { taskId: id, unitId: resolvedUnitId });

  // Trigger queue processing async
  void processQueue();

  const row = db.prepare(`SELECT * FROM task WHERE id = ?`).get(id);
  return rowToTask(row!);
}

export function getTask(id: string): Task | undefined {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM task WHERE id = ?`).get(id);
  if (!row) return undefined;
  return rowToTask(row);
}

export function listTasks(projectId?: string, status?: string): Task[] {
  const db = getDb();
  if (projectId && status) {
    return db.prepare(
      `SELECT t.* FROM task t
       JOIN unit u ON t.unit_id = u.id
       WHERE u.project_id = ? AND t.status = ?
       ORDER BY t.created_at DESC`
    ).all(projectId, status).map(rowToTask);
  }
  if (projectId) {
    return db.prepare(
      `SELECT t.* FROM task t
       JOIN unit u ON t.unit_id = u.id
       WHERE u.project_id = ?
       ORDER BY t.created_at DESC`
    ).all(projectId).map(rowToTask);
  }
  if (status) {
    return db.prepare(
      `SELECT * FROM task WHERE status = ? ORDER BY created_at DESC`
    ).all(status).map(rowToTask);
  }
  return db.prepare(`SELECT * FROM task ORDER BY created_at DESC`).all().map(rowToTask);
}

export function getTaskEvents(taskId: string): Array<{ id: number; type: string; payload: unknown; at: string }> {
  const db = getDb();
  return db.prepare(
    `SELECT * FROM task_event WHERE task_id = ? ORDER BY id ASC`
  ).all(taskId).map(row => ({
    id: row['id'] as number,
    type: row['type'] as string,
    payload: row['payload'] ? (() => { try { return JSON.parse(row['payload'] as string); } catch { return row['payload']; } })() : null,
    at: row['at'] as string,
  }));
}

export function addTaskEvent(taskId: string, type: string, payload?: unknown): void {
  const db = getDb();
  const payloadJson = payload !== undefined ? JSON.stringify(payload) : null;
  db.prepare(
    `INSERT INTO task_event (task_id, type, payload) VALUES (?, ?, ?)`
  ).run(taskId, type, payloadJson);
}

const VALID_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  queued: ['preparing', 'cancelled'],
  preparing: ['running', 'failed', 'cancelled'],
  running: ['waiting', 'checking', 'review', 'failed', 'cancelled'],
  waiting: ['running', 'failed', 'cancelled'],
  checking: ['review', 'failed', 'cancelled'],
  review: ['done', 'reverted', 'failed'],
  done: [],
  reverted: [],
  failed: [],
  cancelled: [],
};

export function updateTaskStatus(
  id: string,
  status: TaskStatus,
  extra?: {
    sessionId?: string;
    summary?: string;
    waitReason?: string;
    tokensIn?: number;
    tokensOut?: number;
  },
): Task | undefined {
  const db = getDb();
  const current = getTask(id);
  if (!current) return undefined;

  const allowed = VALID_TRANSITIONS[current.status] ?? [];
  if (!allowed.includes(status)) {
    throw new Error(`Invalid transition ${current.status} → ${status} for task ${id}`);
  }

  const fields: string[] = ['status = ?'];
  const values: unknown[] = [status];

  if (status === 'running' && !current.startedAt) {
    fields.push("started_at = datetime('now')");
  }
  if (['done', 'failed', 'cancelled', 'reverted'].includes(status)) {
    fields.push("finished_at = datetime('now')");
  }
  if (extra?.sessionId !== undefined) { fields.push('session_id = ?'); values.push(extra.sessionId); }
  if (extra?.summary !== undefined) { fields.push('summary = ?'); values.push(extra.summary); }
  if (extra?.waitReason !== undefined) { fields.push('wait_reason = ?'); values.push(extra.waitReason); }
  if (extra?.tokensIn !== undefined) { fields.push('tokens_in = ?'); values.push(extra.tokensIn); }
  if (extra?.tokensOut !== undefined) { fields.push('tokens_out = ?'); values.push(extra.tokensOut); }

  values.push(id);
  db.prepare(`UPDATE task SET ${fields.join(', ')} WHERE id = ?`).run(...values);

  addTaskEvent(id, 'status_changed', { from: current.status, to: status });
  eventBus.emit('task:status', { taskId: id, status, unitId: current.unitId });

  const row = db.prepare(`SELECT * FROM task WHERE id = ?`).get(id);
  const updatedTask = rowToTask(row!);

  // Notify orchestrator when a task reaches a terminal/review state
  if (['review', 'done', 'failed', 'cancelled', 'reverted'].includes(status)) {
    const summary = updatedTask.summary ?? `Task ${id} → ${status}`;
    // Only inject for orch-sourced tasks (direct tasks don't go through orchestrator)
    if (updatedTask.source === 'orch' && updatedTask.threadId) {
      getInjectCompletion()(updatedTask.threadId, id, summary);
    }
  }

  return updatedTask;
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execAsync(`git ${args.join(' ')}`, { cwd });
    return stdout.trim();
  } catch { return ''; }
}

export async function prepareTask(taskId: string): Promise<void> {
  const task = getTask(taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const db = getDb();
  const unitRow = db.prepare(`SELECT path FROM unit WHERE id = ?`).get(task.unitId);
  if (!unitRow) throw new Error(`Unit not found: ${task.unitId}`);

  updateTaskStatus(taskId, 'preparing');

  const unitPath = unitRow['path'] as string;
  const [baseHead, baseBranch] = await Promise.all([
    runGit(unitPath, ['rev-parse', 'HEAD']),
    runGit(unitPath, ['rev-parse', '--abbrev-ref', 'HEAD']),
  ]);

  const baseDirty = await runGit(unitPath, ['status', '--short']);

  db.prepare(
    `UPDATE task SET base_head = ?, base_branch = ?, base_dirty = ? WHERE id = ?`
  ).run(
    baseHead || null,
    baseBranch || null,
    baseDirty || null,
    taskId,
  );

  addTaskEvent(taskId, 'prepared', { baseHead, baseBranch, baseDirty });
}

export async function startTask(taskId: string): Promise<void> {
  const task = getTask(taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const db = getDb();
  const unitRow = db.prepare(`SELECT name, path, kind, role FROM unit WHERE id = ?`).get(task.unitId);
  if (!unitRow) throw new Error(`Unit not found: ${task.unitId}`);

  const config = loadConfig();
  const unitPath = unitRow['path'] as string;
  const unitName = unitRow['name'] as string;
  const unitKind = unitRow['kind'] as string;
  const unitRole = unitRow['role'] as string | null;

  // Build system prompt based on agent type
  const isRoleAgent = unitKind === 'role' && unitRole;
  const systemPrompt = isRoleAgent
    ? buildRoleSystemPrompt(unitRole, unitName, unitPath)
    : buildUnitSystemPrompt(unitName, unitPath);

  // Role agents: reviewer can't edit, planner can only write docs
  const disallowedTools = isRoleAgent && unitRole === 'reviewer'
    ? ['AskUserQuestion', 'Task', 'Agent', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash']
    : ['AskUserQuestion', 'Task', 'Agent'];

  const runner = await sessionManager.startSession(
    {
      cwd: unitPath,
      model: config.claude.unitModel,
      effort: config.claude.unitEffort,
      kind: 'unit',
      systemPrompt,
      disallowedTools,
    },
    task.prompt,
  );

  const sessionId = runner.sessionId;
  taskSessions.set(taskId, sessionId);

  updateTaskStatus(taskId, 'running', { sessionId });
  globalRunning++;
  runningByUnit.set(task.unitId, (runningByUnit.get(task.unitId) ?? 0) + 1);

  // Update unit status
  db.prepare(`UPDATE unit SET status = 'running' WHERE id = ?`).run(task.unitId);

  // Listen for events: tool tracking, circuit breaker, changed files
  const unsub = eventBus.on(`runner:${sessionId}:event`, (e) => {
    const event = e as { t: string; text?: string; costUsd?: number; name?: string; input?: unknown; isError?: boolean };

    // Track tool_use for file collection and circuit breaker
    // AgentEvent tool_use has { t: 'tool_use', name, input } — NOT 'tool'
    if (event.t === 'tool_use' && event.name) {
      // Circuit breaker: repeated tool+input
      const cbMsg = circuitBreaker.trackToolUse(taskId, event.name, event.input ?? null);
      if (cbMsg) {
        const runner2 = sessionManager.getRunner(sessionId);
        runner2?.inject(cbMsg);
        addTaskEvent(taskId, 'circuit_tripped', { reason: 'repeat_tool', message: cbMsg });
      }

      // Track file edits (Edit, Write, MultiEdit)
      if (['Edit', 'Write', 'MultiEdit'].includes(event.name) && event.input) {
        const inp = event.input as Record<string, unknown>;
        const filePath = inp['file_path'] as string | undefined;
        if (filePath) {
          collectChangedFile(taskId, filePath);
        }
      }
    }

    // Track tool results for error circuit breaker
    if (event.t === 'tool_result') {
      const isErr = (event as { isError?: boolean }).isError ?? false;
      const cbMsg2 = circuitBreaker.trackToolResult(taskId, isErr);
      if (cbMsg2) {
        const runner2 = sessionManager.getRunner(sessionId);
        runner2?.inject(cbMsg2);
        addTaskEvent(taskId, 'circuit_tripped', { reason: 'consecutive_errors', message: cbMsg2 });
      }
    }

    if (event.t === 'result') {
      const usage = runner.usage;
      unsub();
      circuitBreaker.clear(taskId);
      taskSessions.delete(taskId);
      globalRunning = Math.max(0, globalRunning - 1);
      runningByUnit.set(task.unitId, Math.max(0, (runningByUnit.get(task.unitId) ?? 1) - 1));

      // Reset unit status
      const stillRunning = (runningByUnit.get(task.unitId) ?? 0) > 0;
      if (!stillRunning) {
        db.prepare(`UPDATE unit SET status = 'idle' WHERE id = ?`).run(task.unitId);
      }

      // Extract summary + notes from result text
      const resultText = event.text ?? '';
      const { summary, notes } = extractSummaryAndNotes(resultText);

      // Save notes to .aioffice/notes.md
      if (notes.length > 0) {
        void saveNotes(unitPath, notes);
      }

      updateTaskStatus(taskId, 'review', {
        summary: (summary ?? resultText.slice(0, 500)) || undefined,
        tokensIn: usage.input + usage.cacheRead,
        tokensOut: usage.output,
      });

      void processQueue();
    }
  });

  // Handle runner exit without result (failure)
  const unsubExit = eventBus.on(`runner:${sessionId}:exit`, (payload: unknown) => {
    const code = (payload as { code?: number | null })?.code ?? null;
    // If still in running/waiting state, mark failed
    const current = getTask(taskId);
    if (current && ['running', 'waiting', 'preparing'].includes(current.status)) {
      unsub();
      unsubExit();
      taskSessions.delete(taskId);
      globalRunning = Math.max(0, globalRunning - 1);
      runningByUnit.set(task.unitId, Math.max(0, (runningByUnit.get(task.unitId) ?? 1) - 1));

      const stillRunning = (runningByUnit.get(task.unitId) ?? 0) > 0;
      if (!stillRunning) {
        db.prepare(`UPDATE unit SET status = 'idle' WHERE id = ?`).run(task.unitId);
      }

      try {
        updateTaskStatus(taskId, 'failed', { waitReason: `Process exited with code ${code ?? '?'}` });
      } catch { /* already in terminal state */ }
      void processQueue();
    }
  });
}

export async function processQueue(): Promise<void> {
  const config = loadConfig();
  const maxGlobal = config.concurrency.global;
  const maxPerUnit = config.concurrency.perUnit;

  if (globalRunning >= maxGlobal) return;

  const db = getDb();
  const queued = db.prepare(
    `SELECT * FROM task WHERE status = 'queued' ORDER BY created_at ASC`
  ).all().map(rowToTask);

  for (const task of queued) {
    if (globalRunning >= maxGlobal) break;

    const unitCount = runningByUnit.get(task.unitId) ?? 0;
    if (unitCount >= maxPerUnit) continue;

    try {
      await prepareTask(task.id);
      await startTask(task.id);
    } catch (err) {
      console.error(`[task-service] failed to start task ${task.id}:`, err);
      try {
        updateTaskStatus(task.id, 'failed', {
          waitReason: err instanceof Error ? err.message : String(err),
        });
      } catch { /* already terminal */ }
    }
  }
}

export function cancelTask(taskId: string): void {
  const task = getTask(taskId);
  if (!task) return;

  const sessionId = taskSessions.get(taskId);
  if (sessionId) {
    void sessionManager.stop(sessionId);
    taskSessions.delete(taskId);
    circuitBreaker.clear(taskId);
  }

  const cancellable: TaskStatus[] = ['queued', 'preparing', 'running', 'waiting'];
  if (cancellable.includes(task.status)) {
    updateTaskStatus(taskId, 'cancelled');
  }
}

// ---------------------------------------------------------------------------
// Summary / notes extraction
// ---------------------------------------------------------------------------

export function extractSummaryAndNotes(text: string): { summary: string | null; notes: string[] } {
  let summary: string | null = null;
  const notes: string[] = [];

  // Match ## 요약 section
  const summaryMatch = /##\s*요약[\s\S]*?\n([\s\S]*?)(?:\n##|\s*$)/.exec(text);
  if (summaryMatch?.[1]) {
    summary = summaryMatch[1].trim().slice(0, 500) || null;
  }

  // Match ## notes section (English)
  const notesMatch = /##\s*notes[\s\S]*?\n([\s\S]*?)(?:\n##|\s*$)/i.exec(text);
  if (notesMatch?.[1]) {
    const lines = notesMatch[1]
      .split('\n')
      .map(l => l.replace(/^[-*]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 3);
    notes.push(...lines);
  }

  return { summary, notes };
}

// ---------------------------------------------------------------------------
// Changed file tracking
// ---------------------------------------------------------------------------

export function collectChangedFile(taskId: string, filePath: string): void {
  const db = getDb();
  const row = db.prepare(`SELECT changed_files, unit_id FROM task WHERE id = ?`).get(taskId) as
    | { changed_files: string | null; unit_id: string }
    | undefined;
  if (!row) return;

  // Normalize to relative path from unit root (git needs relative paths)
  let relPath = filePath;
  const unitRow = db.prepare(`SELECT path FROM unit WHERE id = ?`).get(row.unit_id) as { path: string } | undefined;
  if (unitRow) {
    const unitRoot = unitRow.path.replace(/\\/g, '/');
    const normalized = filePath.replace(/\\/g, '/');
    if (normalized.startsWith(unitRoot)) {
      relPath = normalized.slice(unitRoot.length).replace(/^\//, '');
    }
  }

  const existing: string[] = row.changed_files ? (JSON.parse(row.changed_files) as string[]) : [];
  if (!existing.includes(relPath)) {
    existing.push(relPath);
    db.prepare(`UPDATE task SET changed_files = ? WHERE id = ?`).run(JSON.stringify(existing), taskId);
  }
}

// ---------------------------------------------------------------------------
// Notes persistence
// ---------------------------------------------------------------------------

async function saveNotes(unitPath: string, newNotes: string[]): Promise<void> {
  try {
    const notesDir = path.join(unitPath, '.aioffice');
    fs.mkdirSync(notesDir, { recursive: true });
    const notesPath = path.join(notesDir, 'notes.md');

    let existing: string[] = [];
    if (fs.existsSync(notesPath)) {
      existing = fs.readFileSync(notesPath, 'utf-8')
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);
    }

    // Dedup and limit to 50 lines
    const merged = [...new Set([...existing, ...newNotes])].slice(0, 50);
    fs.writeFileSync(notesPath, merged.join('\n') + '\n', 'utf-8');
  } catch (err) {
    console.error('[task-service] saveNotes error:', err);
  }
}

// ---------------------------------------------------------------------------
// Commit / revert
// ---------------------------------------------------------------------------

export async function commitTask(taskId: string, message?: string): Promise<{ hash: string }> {
  const task = getTask(taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const db = getDb();
  const unitRow = db.prepare(`SELECT path FROM unit WHERE id = ?`).get(task.unitId) as
    | { path: string }
    | undefined;
  if (!unitRow) throw new Error(`Unit not found: ${task.unitId}`);

  const taskRow = db.prepare(`SELECT changed_files, summary FROM task WHERE id = ?`).get(taskId) as
    | { changed_files: string | null; summary: string | null }
    | undefined;
  const files: string[] = taskRow?.changed_files ? (JSON.parse(taskRow.changed_files) as string[]) : [];

  if (files.length === 0) throw new Error(`No changed files recorded for task ${taskId}`);

  const commitMsg = message ?? (await generateCommitMessage(unitRow.path, files, taskRow?.summary ?? ''));
  const { hash } = await commitFiles(unitRow.path, files, commitMsg);

  addTaskEvent(taskId, 'committed', { hash, files, message: commitMsg });
  updateTaskStatus(taskId, 'done', { summary: task.summary ?? undefined });

  return { hash };
}

export async function revertTask(
  taskId: string,
): Promise<{ reverted: string[]; deleted: string[] }> {
  const task = getTask(taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const db = getDb();
  const unitRow = db.prepare(`SELECT path FROM unit WHERE id = ?`).get(task.unitId) as
    | { path: string }
    | undefined;
  if (!unitRow) throw new Error(`Unit not found: ${task.unitId}`);

  const taskRow = db.prepare(
    `SELECT changed_files, base_head FROM task WHERE id = ?`,
  ).get(taskId) as { changed_files: string | null; base_head: string | null } | undefined;

  const files: string[] = taskRow?.changed_files ? (JSON.parse(taskRow.changed_files) as string[]) : [];
  const baseHead = taskRow?.base_head ?? '';

  if (!baseHead) throw new Error(`No base_head recorded for task ${taskId}`);

  const { reverted, newFilesDeleted } = await revertFiles(unitRow.path, baseHead, files);
  addTaskEvent(taskId, 'reverted', { reverted, deleted: newFilesDeleted });
  updateTaskStatus(taskId, 'reverted');

  return { reverted, deleted: newFilesDeleted };
}

// ---------------------------------------------------------------------------
// Follow-up / steer
// ---------------------------------------------------------------------------

export async function followupTask(taskId: string, text: string): Promise<Task> {
  const task = getTask(taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const db = getDb();
  const unitRow = db.prepare(`SELECT path FROM unit WHERE id = ?`).get(task.unitId) as
    | { path: string }
    | undefined;
  if (!unitRow) throw new Error(`Unit not found: ${task.unitId}`);

  // If a session is still live, just send the message
  if (task.sessionId && sessionManager.getRunner(task.sessionId)?.alive) {
    sessionManager.sendMessage(task.sessionId, text);
    addTaskEvent(taskId, 'followup', { text });
    return task;
  }

  // Otherwise create a new task that resumes the existing session
  const newTask = createTask({
    threadId: task.threadId,
    unitId: task.unitId,
    prompt: text,
    source: task.source,
    title: `Follow-up: ${text.slice(0, 60)}`,
  });

  // If previous session ID is known, link it so the runner can resume
  if (task.sessionId) {
    db.prepare(`UPDATE task SET session_id = ? WHERE id = ?`).run(task.sessionId, newTask.id);
    addTaskEvent(newTask.id, 'followup_of', { originalTaskId: taskId, sessionId: task.sessionId });
  }

  return getTask(newTask.id) ?? newTask;
}

export function steerTask(taskId: string, text: string): boolean {
  const task = getTask(taskId);
  if (!task?.sessionId) return false;
  const injected = sessionManager.inject(task.sessionId, text);
  if (injected) {
    addTaskEvent(taskId, 'steered', { text });
  }
  return injected;
}

// ---------------------------------------------------------------------------
// Diff endpoint helper
// ---------------------------------------------------------------------------

export async function getTaskDiff(taskId: string): Promise<
  Array<{ file: string; status: string; diff: string }>
> {
  const task = getTask(taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const db = getDb();
  const unitRow = db.prepare(`SELECT path FROM unit WHERE id = ?`).get(task.unitId) as
    | { path: string }
    | undefined;
  if (!unitRow) throw new Error(`Unit not found: ${task.unitId}`);

  const taskRow = db.prepare(
    `SELECT changed_files, base_head FROM task WHERE id = ?`,
  ).get(taskId) as { changed_files: string | null; base_head: string | null } | undefined;

  const files: string[] = taskRow?.changed_files ? (JSON.parse(taskRow.changed_files) as string[]) : [];
  const baseHead = taskRow?.base_head ?? '';

  if (files.length === 0) return [];

  // getDiff handles empty baseHead gracefully (treats all files as added)
  return getDiff(unitRow.path, baseHead, files);
}

// ---------------------------------------------------------------------------
// Unit system prompt (ARCH 6.2)
// ---------------------------------------------------------------------------

function buildUnitSystemPrompt(unitName: string, unitPath: string): string {
  const lines: string[] = [
    `You are the developer for the "${unitName}" unit.`,
    `Your working directory is: ${unitPath}`,
    '',
    'Rules:',
    '- Do NOT modify files outside your working directory.',
    '- Read .aioffice/map.md first to understand the codebase structure before making changes.',
    '- If an API contract or type is unclear, do NOT guess — ask via ask_lead.',
    '- Do NOT run git push, deploy, or delete databases.',
    '- Commits will be handled by the user.',
    '',
    'When you finish, end with this format:',
    '## 요약',
    '- 변경: ...',
    '- 확인한 것: ...',
    '- 남은 것/주의: ...',
    '## notes',
    '- (things the next task should know, 0-3 lines, omit if none)',
  ];

  // Try to load profile, notes, map
  for (const fileName of ['profile.md', 'notes.md', 'map.md']) {
    const filePath = path.join(unitPath, '.aioffice', fileName);
    try {
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath, 'utf-8').trim();
        if (content) {
          lines.push('', `--- ${fileName} ---`, content);
        }
      }
    } catch { /* ignore read errors */ }
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Role agent system prompts
// ---------------------------------------------------------------------------

const ROLE_PROMPTS: Record<string, string> = {
  planner: `You are the planner/PM for this project.
Your job is to analyze requirements, create specifications, and write planning documents.
You do NOT write code. You write markdown documents (.md) in the project root or docs/ folder.

When given a feature request:
1. Analyze the requirements and break them into tasks
2. Identify which code units need to be changed
3. Define acceptance criteria
4. Write the plan as a markdown document

Output format:
## 요약
- 작성한 문서: ...
- 주요 결정: ...
- 남은 것/주의: ...`,

  tester: `You are the QA tester for this project.
Your job is to review code changes, write test scenarios, and run existing tests.
You can READ all code but should only WRITE test files.

When given a task:
1. Understand what was changed (read diffs, source files)
2. Identify edge cases and potential bugs
3. Write or update test files
4. Run existing test commands if available

Output format:
## 요약
- 테스트 결과: ...
- 발견한 문제: ...
- 남은 것/주의: ...`,

  reviewer: `You are the code reviewer for this project.
Your job is to review code quality, find bugs, and suggest improvements.
You do NOT modify code. You write review comments as a markdown report.

When reviewing:
1. Read the changed files
2. Check for bugs, security issues, performance problems
3. Verify coding conventions are followed
4. Write a review report

Output format:
## 요약
- 리뷰 결과: 승인/수정요청
- 주요 피드백: ...
- 남은 것/주의: ...`,
};

function buildRoleSystemPrompt(role: string, unitName: string, projectRootPath: string): string {
  const base = ROLE_PROMPTS[role] ?? `You are the ${role} agent for this project.`;
  return `${base}

Your name is "${unitName}".
Project root: ${projectRootPath}
Respond in Korean (한국어).`;
}

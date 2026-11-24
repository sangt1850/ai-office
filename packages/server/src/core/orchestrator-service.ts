/**
 * orchestrator-service.ts
 * Manages orchestrator Claude sessions per thread.
 * Handles starting/resuming sessions, injecting task completion notices,
 * and streaming orch events to the WS layer.
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getDb } from '../db/index.js';
import { sessionManager } from '../claude/index.js';
import { eventBus } from '../event-bus.js';
import { loadConfig, getDataDir } from '../config.js';
import { getProject, listUnits } from './project-service.js';
import { getThread } from './thread-service.js';
import { getTask, listTasks } from './task-service.js';
import { addMessage } from './thread-service.js';
import type { Unit } from '@ai-office/shared';

// Pending completion injections queued when orch session is dead
const pendingInjections = new Map<string, string[]>(); // threadId → messages[]

/** Build the orchestrator system prompt from template + unit list. */
function buildSystemPrompt(units: Unit[]): string {
  const templatePath = path.join(
    import.meta.dirname,
    '../prompts/orchestrator.md',
  );

  let template = '';
  if (fs.existsSync(templatePath)) {
    template = fs.readFileSync(templatePath, 'utf-8');
  } else {
    // Fallback inline template
    template = `너는 이 프로젝트의 테크 리드다. 코드를 직접 수정하지 않는다.

## Unit 목록
{{UNIT_LIST}}

## 판단 규칙
1. 설명·설계·흐름 정리 → 먼저 관련 unit에 ask로 물어 사실을 모으고 네가 종합한다.
2. 한 unit 수정 → delegate 1회 후 턴을 끝낸다.
3. 여러 unit 수정 → 계약을 정하는 unit(보통 api)을 먼저 delegate하고 턴을 끝낸다.
   완료 알림을 받으면 write_shared("API 계약")로 기록하고 나머지를 delegate한다.
4. 모호하면 실행 전에 사용자에게 한 번만 묻는다.

delegate 프롬프트에 반드시 포함할 것: 목표, 완료 조건, 관련 파일 경로, 참조할 shared 섹션, 하지 말 것, 사용자 원문.
완료 알림을 기다리며 폴링하지 않는다. 서버가 [작업 완료 알림]을 보내준다.
실패 알림을 받으면 원인을 요약하고 재시도는 1회까지만 한다.
최종 응답은 unit별 3줄 이내. diff나 코드는 붙이지 않는다.`;
  }

  const unitList = units
    .map(
      (u) =>
        `- **${u.name}** (${u.kind}${u.stack ? `, ${u.stack}` : ''}) — ${u.path} [상태: ${u.status}]`,
    )
    .join('\n');

  return template.replace('{{UNIT_LIST}}', unitList);
}

/** Generate MCP config JSON file for orchestrator. Returns the config path. */
function writeMcpConfig(
  threadId: string,
  projectId: string,
  port: number,
): string {
  const mcpDir = path.join(getDataDir(), 'mcp');
  fs.mkdirSync(mcpDir, { recursive: true });

  const configPath = path.join(mcpDir, `office-${threadId}.json`);
  const config = {
    mcpServers: {
      office: {
        type: 'http',
        url: `http://127.0.0.1:${port}/mcp/office?threadId=${threadId}&projectId=${projectId}`,
      },
    },
  };

  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8');
  return configPath;
}

/**
 * Collect tasks created since last orch turn for context injection.
 * Returns a summary string to prepend to the user message, or empty string.
 */
function buildContextPrefix(threadId: string): string {
  const tasks = listTasks(undefined, undefined);
  const threadTasks = tasks.filter(
    (t) =>
      t.threadId === threadId &&
      t.source === 'orch' &&
      ['queued', 'preparing', 'running', 'waiting'].includes(t.status),
  );

  if (threadTasks.length === 0) return '';

  const lines = threadTasks.map((t) => `- ${t.id}: ${t.title} [${t.status}]`);
  return `[현재 진행 중인 작업]\n${lines.join('\n')}\n\n`;
}

/**
 * Start or resume an orchestrator session for the given thread,
 * then send the user message to it.
 */
export async function startOrchSession(
  threadId: string,
  userMessage: string,
): Promise<void> {
  const thread = getThread(threadId);
  if (!thread) throw new Error(`Thread not found: ${threadId}`);

  const project = getProject(thread.projectId);
  if (!project) throw new Error(`Project not found: ${thread.projectId}`);

  const units = listUnits(thread.projectId);
  const config = loadConfig();
  const port = config.server.port;

  // Write MCP config
  const mcpConfigPath = writeMcpConfig(threadId, thread.projectId, port);

  // Build the message to send (with context prefix)
  const contextPrefix = buildContextPrefix(threadId);
  const fullMessage = contextPrefix + userMessage;

  // Flush any pending injections
  const pending = pendingInjections.get(threadId) ?? [];
  pendingInjections.delete(threadId);

  // Check if there's a live orch session already
  if (thread.orchSessionId) {
    const existingRunner = sessionManager.getRunner(thread.orchSessionId);
    if (existingRunner?.alive) {
      // Session is live — send pending injections first, then user message
      for (const msg of pending) {
        existingRunner.inject(msg);
      }
      existingRunner.sendMessage(fullMessage);
      return;
    }
    // Session exists in DB but runner is dead → resume it
    try {
      const systemPrompt = buildSystemPrompt(units);
      const runner = await sessionManager.startSession(
        {
          resume: thread.orchSessionId,
          cwd: project.rootPath,
          model: config.claude.orchestratorModel,
          kind: 'orch',
          systemPrompt,
          includePartial: true,
          disallowedTools: [
            'AskUserQuestion',
            'Edit',
            'Write',
            'MultiEdit',
            'NotebookEdit',
            'Bash',
            'Task',
            'Agent',
            'WebSearch',
            'WebFetch',
          ],
        },
        fullMessage,
      );

      // Wire up streaming events to WS + message saving
      wireOrchEvents(threadId, runner.sessionId);

      // Inject pending completions
      for (const msg of pending) {
        runner.inject(msg);
      }

      return;
    } catch (err) {
      // Resume failed — start fresh
      console.error('[orch] resume failed, starting fresh:', err);
    }
  }

  // Create a new orch session
  const systemPrompt = buildSystemPrompt(units);
  const newSessionId = randomUUID();

  try {
    const runner = await sessionManager.startSession(
      {
        sessionId: newSessionId,
        cwd: project.rootPath,
        model: config.claude.orchestratorModel,
        kind: 'orch',
        systemPrompt,
        includePartial: true,
        disallowedTools: [
          'AskUserQuestion',
          'Edit',
          'Write',
          'MultiEdit',
          'NotebookEdit',
          'Bash',
          'Task',
          'Agent',
          'WebSearch',
          'WebFetch',
        ],
      },
      fullMessage,
    );

    // Save orch_session_id to thread
    const db = getDb();
    db.prepare(`UPDATE thread SET orch_session_id = ? WHERE id = ?`).run(
      runner.sessionId,
      threadId,
    );

    // Wire up streaming events to WS + message saving
    wireOrchEvents(threadId, runner.sessionId);

    // Inject pending completions
    for (const msg of pending) {
      runner.inject(msg);
    }
  } catch (err) {
    // Emit error as system message
    const errorMsg =
      err instanceof Error ? err.message : String(err);
    addMessage(
      threadId,
      'system',
      `오케스트레이터 시작 실패: ${errorMsg}`,
    );
    eventBus.emit('ws:broadcast', {
      type: 'orch.error',
      threadId,
      error: errorMsg,
    });
    throw err;
  }
}

/** Wire orchestrator runner events to WS broadcast and message persistence. */
function wireOrchEvents(threadId: string, sessionId: string): void {
  let accumulatedText = '';
  let messageId: string | null = null;

  const unsub = eventBus.on(`runner:${sessionId}:event`, (payload) => {
    const event = payload as { t: string; text?: string; ok?: boolean };

    if (event.t === 'text_delta' && event.text) {
      accumulatedText += event.text;
      eventBus.emit('ws:broadcast', {
        type: 'orch.delta',
        threadId,
        sessionId,
        text: event.text,
        at: new Date().toISOString(),
      });
    }

    if (event.t === 'text' && event.text) {
      // Full text block completed — use as accumulated
      accumulatedText = event.text;
    }

    if (event.t === 'tool_use') {
      const toolEvent = payload as { t: string; name?: string; input?: unknown };
      eventBus.emit('ws:broadcast', {
        type: 'orch.step',
        threadId,
        sessionId,
        tool: toolEvent.name ?? 'unknown',
        input: toolEvent.input,
        at: new Date().toISOString(),
      });
    }

    if (event.t === 'result') {
      const finalText = event.text ?? accumulatedText;

      // Save the orch response as a message
      const msg = addMessage(threadId, 'orch', finalText || '(완료)', null);
      messageId = msg.id;

      eventBus.emit('ws:broadcast', {
        type: 'orch.done',
        threadId,
        sessionId,
        text: finalText,
        at: new Date().toISOString(),
      });
      eventBus.emit('ws:broadcast', {
        type: 'message.created',
        payload: msg,
        message: msg,
      });

      accumulatedText = '';
      unsub();
    }
  });

  // Handle runner exit without result (error/kill)
  const unsubExit = eventBus.on(`runner:${sessionId}:exit`, () => {
    unsub();
    unsubExit();
    if (accumulatedText) {
      const msg = addMessage(
        threadId,
        'orch',
        accumulatedText,
        { partial: true },
      );
      eventBus.emit('ws:broadcast', { type: 'message.created', message: msg });
    }
  });
}

/**
 * Inject a task completion notification into the orch session.
 * If the session is dead, queue for the next startOrchSession call.
 */
export function injectCompletion(
  threadId: string,
  taskId: string,
  summary: string,
): void {
  const thread = getThread(threadId);
  if (!thread) return;

  const task = getTask(taskId);
  const isSuccess = task?.status === 'review' || task?.status === 'done';
  const statusLabel = isSuccess ? '성공' : '실패';
  const unitId = task?.unitId ?? '?';

  const notification = `[작업 완료 알림] ${taskId} (unit: ${unitId}) ${statusLabel}\n요약: ${summary}`;

  // Try live session first
  if (thread.orchSessionId) {
    const runner = sessionManager.getRunner(thread.orchSessionId);
    if (runner?.alive) {
      runner.inject(notification);
      return;
    }
  }

  // Queue for next session
  const queue = pendingInjections.get(threadId) ?? [];
  queue.push(notification);
  pendingInjections.set(threadId, queue);
}

/**
 * mcp/server.ts
 * Minimal Streamable HTTP MCP JSON-RPC handler for the orchestrator.
 * Mounted at POST /mcp/office in Fastify.
 * Handles: tools/list, tools/call
 */

import { getDb } from '../db/index.js';
import { listUnits, getUnit } from '../core/project-service.js';
import { getProject } from '../core/project-service.js';
import { createTask, getTask, cancelTask, steerTask, listTasks } from '../core/task-service.js';
import { readShared, writeShared } from '../core/shared-service.js';
import { runOneshot } from '../claude/runner.js';
import { loadConfig } from '../config.js';
import type { Unit } from '@ai-office/shared';

// ---------------------------------------------------------------------------
// JSON-RPC types
// ---------------------------------------------------------------------------

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

function ok(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function err(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message, data } };
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const TOOL_LIST = [
  {
    name: 'list_units',
    description: 'List all units (repos/subfolders) in the project with their status.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'delegate',
    description:
      'Delegate a task to a specific unit. Returns immediately with taskId. ' +
      'The server will inject a [작업 완료 알림] when done.',
    inputSchema: {
      type: 'object',
      properties: {
        unit: { type: 'string', description: 'Unit name or id' },
        prompt: { type: 'string', description: 'Full task prompt for the unit agent' },
        title: { type: 'string', description: 'Short task title (optional)' },
      },
      required: ['unit', 'prompt'],
    },
  },
  {
    name: 'ask',
    description:
      'Run a one-shot query against a unit and return the answer synchronously. ' +
      'Use for fact-gathering (read-only). Do NOT use for code changes.',
    inputSchema: {
      type: 'object',
      properties: {
        unit: { type: 'string', description: 'Unit name or id' },
        question: { type: 'string', description: 'The question to ask' },
      },
      required: ['unit', 'question'],
    },
  },
  {
    name: 'message',
    description: 'Send a steering message to a running task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task id (e.g. T-3)' },
        text: { type: 'string', description: 'Message to inject' },
      },
      required: ['taskId', 'text'],
    },
  },
  {
    name: 'cancel',
    description: 'Cancel a running or queued task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task id' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'status',
    description: 'Get the status of all units and their active tasks.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'read_shared',
    description: 'Read the shared.md knowledge base, optionally a specific section.',
    inputSchema: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          description: 'Section name to filter (e.g. "API 계약"). Omit for full file.',
        },
      },
      required: [],
    },
  },
  {
    name: 'write_shared',
    description: 'Write to a section in shared.md.',
    inputSchema: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          description: 'Section name (e.g. "API 계약", "포트", "결정사항", "용어")',
        },
        text: { type: 'string', description: 'Content to write' },
        mode: {
          type: 'string',
          enum: ['replace', 'append'],
          description: 'replace: overwrite section; append: add to it',
        },
      },
      required: ['section', 'text', 'mode'],
    },
  },
  {
    name: 'answer_unit',
    description: '(P5 stub) Answer a question raised by a unit agent.',
    inputSchema: {
      type: 'object',
      properties: {
        questionId: { type: 'string' },
        text: { type: 'string' },
      },
      required: ['questionId', 'text'],
    },
  },
];

// ---------------------------------------------------------------------------
// Tool execution
// ---------------------------------------------------------------------------

/** Resolve a unit by name or id within a project. */
function resolveUnit(projectId: string, unitRef: string): Unit | undefined {
  const units = listUnits(projectId);
  return (
    units.find((u) => u.name === unitRef || u.id === unitRef) ??
    undefined
  );
}

/** Execute a tool call and return the result content. */
export async function executeTool(
  toolName: string,
  toolInput: Record<string, unknown>,
  projectId: string,
  threadId: string,
): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  const text = (s: unknown) => [{ type: 'text' as const, text: String(s) }];

  switch (toolName) {
    case 'list_units': {
      const units = listUnits(projectId);
      const rows = units.map(
        (u) =>
          `${u.name} | ${u.kind}${u.stack ? `/${u.stack}` : ''} | ${u.path} | ${u.status}`,
      );
      return { content: text(`name | kind/stack | path | status\n${rows.join('\n')}`) };
    }

    case 'delegate': {
      const unitRef = toolInput['unit'] as string;
      const prompt = toolInput['prompt'] as string;
      const title = toolInput['title'] as string | undefined;

      const unit = resolveUnit(projectId, unitRef);
      if (!unit) {
        return { content: text(`Error: unit "${unitRef}" not found`) };
      }

      const task = createTask({
        threadId,
        unitId: unit.id,
        prompt,
        source: 'orch',
        title: title ?? prompt.slice(0, 80),
      });

      return { content: text(JSON.stringify({ taskId: task.id })) };
    }

    case 'ask': {
      const unitRef = toolInput['unit'] as string;
      const question = toolInput['question'] as string;

      const unit = resolveUnit(projectId, unitRef);
      if (!unit) {
        return { content: text(`Error: unit "${unitRef}" not found`) };
      }

      const config = loadConfig();
      try {
        const result = await runOneshot({
          prompt: question,
          cwd: unit.path,
          model: config.claude.oneshotModel,
          maxTurns: 1,
        });
        return { content: text(result.text || '(no response)') };
      } catch (err_) {
        return {
          content: text(`Error: ${err_ instanceof Error ? err_.message : String(err_)}`),
        };
      }
    }

    case 'message': {
      const taskId = toolInput['taskId'] as string;
      const msgText = toolInput['text'] as string;

      const ok_ = steerTask(taskId, msgText);
      return { content: text(JSON.stringify({ ok: ok_ })) };
    }

    case 'cancel': {
      const taskId = toolInput['taskId'] as string;
      cancelTask(taskId);
      return { content: text(JSON.stringify({ ok: true })) };
    }

    case 'status': {
      const units = listUnits(projectId);
      const tasks = listTasks(projectId);
      const activeTasks = tasks.filter((t) =>
        ['queued', 'preparing', 'running', 'waiting'].includes(t.status),
      );

      const unitStatus = units.map((u) => {
        const unitTasks = activeTasks.filter((t) => t.unitId === u.id);
        return {
          name: u.name,
          status: u.status,
          tasks: unitTasks.map((t) => ({ id: t.id, status: t.status, title: t.title })),
        };
      });

      return { content: text(JSON.stringify(unitStatus, null, 2)) };
    }

    case 'read_shared': {
      const section = toolInput['section'] as string | undefined;
      try {
        const content = readShared(projectId, section);
        return { content: text(content) };
      } catch (err_) {
        return {
          content: text(`Error: ${err_ instanceof Error ? err_.message : String(err_)}`),
        };
      }
    }

    case 'write_shared': {
      const section = toolInput['section'] as string;
      const writeText = toolInput['text'] as string;
      const mode = toolInput['mode'] as 'replace' | 'append';

      try {
        writeShared(projectId, section, writeText, mode, `orch:${threadId}`);
        return { content: text(JSON.stringify({ ok: true })) };
      } catch (err_) {
        return {
          content: text(`Error: ${err_ instanceof Error ? err_.message : String(err_)}`),
        };
      }
    }

    case 'answer_unit': {
      // P5 stub
      return { content: text(JSON.stringify({ ok: true, stub: true })) };
    }

    default:
      return { content: text(`Unknown tool: ${toolName}`) };
  }
}

// ---------------------------------------------------------------------------
// JSON-RPC handler
// ---------------------------------------------------------------------------

export async function handleMcpRequest(
  body: unknown,
  projectId: string,
  threadId: string,
): Promise<JsonRpcResponse> {
  // Validate JSON-RPC envelope
  if (typeof body !== 'object' || body === null) {
    return err(null, -32600, 'Invalid Request');
  }

  const req = body as Partial<JsonRpcRequest>;
  const id = req.id ?? null;

  if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return err(id, -32600, 'Invalid Request');
  }

  const method = req.method;
  const params = req.params ?? {};

  try {
    switch (method) {
      case 'tools/list':
        return ok(id, { tools: TOOL_LIST });

      case 'tools/call': {
        const toolName = params['name'] as string | undefined;
        const toolInput = (params['arguments'] ?? {}) as Record<string, unknown>;

        if (!toolName) {
          return err(id, -32602, 'Missing tool name');
        }

        // Validate project/thread exist
        const project = getProject(projectId);
        if (!project) {
          return err(id, -32602, `Project not found: ${projectId}`);
        }

        const result = await executeTool(toolName, toolInput, projectId, threadId);
        return ok(id, result);
      }

      // MCP protocol handshake methods (return minimal valid responses)
      case 'initialize':
        return ok(id, {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'ai-office', version: '1.0.0' },
          capabilities: { tools: {} },
        });

      case 'notifications/initialized':
        return ok(id, {});

      case 'ping':
        return ok(id, {});

      default:
        return err(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return err(id, -32603, 'Internal error', message);
  }
}

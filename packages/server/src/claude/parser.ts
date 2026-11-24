import type { AgentEvent } from '@ai-office/shared';

/**
 * CLI stream-json 한 줄(JSON)을 내부 AgentEvent로 변환한다.
 * 모르는 이벤트는 { t: 'unknown' }으로 보존한다.
 */
export function parseStreamLine(line: string): AgentEvent | null {
  if (!line.trim()) return null;

  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }

  const type = raw['type'] as string | undefined;
  if (!type) return { t: 'unknown', raw };

  switch (type) {
    case 'system':
      return parseSystemEvent(raw);
    case 'assistant':
      return parseAssistantEvent(raw);
    case 'user':
      return parseUserEvent(raw);
    case 'rate_limit_event':
      return parseRateLimitEvent(raw);
    case 'result':
      return parseResultEvent(raw);
    case 'stream_event':
      return parseStreamEvent(raw);
    default:
      return { t: 'unknown', raw };
  }
}

function parseSystemEvent(raw: Record<string, unknown>): AgentEvent {
  const subtype = raw['subtype'] as string | undefined;

  if (subtype === 'init') {
    return {
      t: 'init',
      sessionId: str(raw, 'session_id'),
      model: str(raw, 'model'),
      tools: (raw['tools'] as string[]) ?? [],
      cwd: raw['cwd'] as string | undefined,
      permissionMode: raw['permissionMode'] as string | undefined,
      version: raw['claude_code_version'] as string | undefined,
    };
  }

  if (subtype === 'hook_started' || subtype === 'hook_response') {
    return {
      t: 'hook_callback',
      requestId: str(raw, 'hook_id'),
      hookName: str(raw, 'hook_name'),
      hookEvent: str(raw, 'hook_event'),
    };
  }

  return { t: 'system', subtype: subtype ?? 'unknown', raw };
}

function parseAssistantEvent(raw: Record<string, unknown>): AgentEvent | null {
  const message = raw['message'] as Record<string, unknown> | undefined;
  if (!message) return { t: 'unknown', raw };

  const content = message['content'] as Array<Record<string, unknown>> | undefined;
  if (!content || content.length === 0) return null;

  // Return the last content block (incremental pattern)
  const last = content[content.length - 1]!;
  const blockType = last['type'] as string;
  const msgId = message['id'] as string | undefined;

  // Extract usage from assistant message
  const usage = message['usage'] as Record<string, unknown> | undefined;

  switch (blockType) {
    case 'text':
      return {
        t: 'text',
        text: last['text'] as string,
        messageId: msgId,
      };
    case 'thinking':
      return {
        t: 'thinking',
        text: (last['thinking'] as string) ?? '',
      };
    case 'tool_use':
      return {
        t: 'tool_use',
        id: str(last, 'id'),
        name: str(last, 'name'),
        input: last['input'],
      };
    default:
      return { t: 'unknown', raw };
  }
}

function parseUserEvent(raw: Record<string, unknown>): AgentEvent | null {
  const message = raw['message'] as Record<string, unknown> | undefined;
  if (!message) return { t: 'unknown', raw };

  const content = message['content'] as Array<Record<string, unknown>> | undefined;
  if (!content) return null;

  // Look for tool_result
  for (const block of content) {
    if (block['type'] === 'tool_result') {
      const isError = block['is_error'] === true;
      let output = '';
      const contentField = block['content'];
      if (typeof contentField === 'string') {
        output = contentField;
      } else if (Array.isArray(contentField)) {
        output = contentField.map(c => {
          if (typeof c === 'object' && c !== null && 'text' in c) return (c as Record<string, string>)['text'];
          return JSON.stringify(c);
        }).join('');
      }

      return {
        t: 'tool_result',
        id: str(block, 'tool_use_id'),
        output,
        isError,
      };
    }
  }

  return null;
}

function parseRateLimitEvent(raw: Record<string, unknown>): AgentEvent {
  const info = raw['rate_limit_info'] as Record<string, unknown> | undefined;
  return {
    t: 'rate_limit',
    info: {
      status: info?.['status'] as string ?? 'unknown',
      resetsAt: info?.['resetsAt'] as number | undefined,
      rateLimitType: info?.['rateLimitType'] as string | undefined,
      overageStatus: info?.['overageStatus'] as string | undefined,
      overageResetsAt: info?.['overageResetsAt'] as number | undefined,
      isUsingOverage: info?.['isUsingOverage'] as boolean | undefined,
    },
  };
}

function parseResultEvent(raw: Record<string, unknown>): AgentEvent {
  const usage = raw['usage'] as Record<string, unknown> | undefined;
  return {
    t: 'result',
    ok: raw['is_error'] !== true,
    text: (raw['result'] as string) ?? '',
    turns: (raw['num_turns'] as number) ?? 0,
    ms: (raw['duration_ms'] as number) ?? 0,
    costUsd: raw['total_cost_usd'] as number | undefined,
    sessionId: raw['session_id'] as string | undefined,
    stopReason: raw['stop_reason'] as string | undefined,
  };
}

function parseStreamEvent(raw: Record<string, unknown>): AgentEvent | null {
  const event = raw['event'] as Record<string, unknown> | undefined;
  if (!event) return null;

  const eventType = event['type'] as string;

  if (eventType === 'content_block_delta') {
    const delta = event['delta'] as Record<string, unknown> | undefined;
    if (delta?.['type'] === 'text_delta') {
      return {
        t: 'text_delta',
        text: (delta['text'] as string) ?? '',
      };
    }
  }

  // stream_event that's not text_delta — skip (message_start, content_block_start/stop, message_delta/stop)
  return null;
}

function str(obj: Record<string, unknown>, key: string): string {
  return (obj[key] as string) ?? '';
}

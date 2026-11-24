/**
 * Message router: implements ARCH 5.1 routing rules.
 * Maps thread message text + focus to a routing decision.
 */

export type RouteResult =
  | { type: 'command'; command: string; args: string[] }
  | { type: 'ask'; unitName: string; question: string }
  | { type: 'direct'; unitNames: string[]; text: string; units: string[]; prompt: string }
  | { type: 'orch'; text: string }
  | { type: 'system'; message: string };

/** Thread-like object accepted by the 2-arg overload used by API layer. */
interface ThreadLike {
  id: string;
  focus: string;
}

/**
 * Route a user message according to ARCH 5.1 rules.
 *
 * Overloads:
 *   routeMessage(thread, text)         — called by API layer with Thread object
 *   routeMessage(threadId, text, focus) — called directly with explicit focus
 */
export function routeMessage(threadOrId: string | ThreadLike, text: string, focus?: string): RouteResult {
  const resolvedFocus = typeof threadOrId === 'string'
    ? (focus ?? 'all')
    : threadOrId.focus;
  const threadId = typeof threadOrId === 'string' ? threadOrId : threadOrId.id;
  void threadId; // used for future context lookup
  const trimmed = text.trim();

  // Rule 1: /command → parse command
  if (trimmed.startsWith('/')) {
    const parts = trimmed.slice(1).split(/\s+/);
    const command = parts[0] ?? '';
    const args = parts.slice(1);

    // /plan is a special case that routes to orchestrator
    if (command === 'plan') {
      return orchestratorResult(text);
    }

    return { type: 'command', command, args };
  }

  // Rule 2: ?unit question → ask a unit
  const askMatch = /^\?(\S+)\s+(.+)$/s.exec(trimmed);
  if (askMatch) {
    const unitName = askMatch[1]!;
    const question = askMatch[2]!;
    return { type: 'ask', unitName, question };
  }

  // Rule 3: @unit or @unit1,unit2 → direct
  const directMatch = /^@(\S+)\s*([\s\S]*)$/.exec(trimmed);
  if (directMatch) {
    const target = directMatch[1]!;
    const rest = directMatch[2]?.trim() ?? '';

    if (target === 'all') {
      // @all → orchestrator
      return orchestratorResult(rest || text);
    }

    // @unit1,unit2,...
    const unitNames = target.split(',').map(s => s.trim()).filter(Boolean);
    const body = rest || text;
    return { type: 'direct', unitNames, units: unitNames, text: body, prompt: body };
  }

  // Rule 4: focus is a unit → route directly to it
  if (resolvedFocus && resolvedFocus !== 'all') {
    return { type: 'direct', unitNames: [resolvedFocus], units: [resolvedFocus], text, prompt: text };
  }

  // Rule 5: focus is 'all' → orchestrator
  return orchestratorResult(text);
}

function orchestratorResult(text: string): RouteResult {
  return { type: 'orch', text };
}

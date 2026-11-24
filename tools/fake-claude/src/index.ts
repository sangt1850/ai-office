#!/usr/bin/env node
/**
 * fake-claude: replays fixture files for testing.
 *
 * Usage:
 *   FAKE_CLAUDE_SCENARIO=fixtures/simple.jsonl fake-claude -p "..."
 *   Or prompt containing: #scenario:<name>
 *
 * Supports:
 *   - --output-format stream-json (required)
 *   - --session-id / --resume (echoed in events)
 *   - $await lines in scenario for waiting on stdin
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);

// Parse key arguments
function getArg(name: string): string | undefined {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

const sessionId = getArg('--session-id') ?? getArg('--resume') ?? 'fake-session-' + Date.now();
const prompt = getArg('-p') ?? '';

// Find scenario
let scenarioPath = process.env['FAKE_CLAUDE_SCENARIO'] ?? '';

if (!scenarioPath) {
  const match = prompt.match(/#scenario:(\S+)/);
  if (match?.[1]) {
    // Try multiple locations
    const candidates = [
      path.resolve('fixtures', `${match[1]}.jsonl`),
      path.resolve(import.meta.dirname, '../../../fixtures', `${match[1]}.jsonl`),
    ];
    scenarioPath = candidates.find(p => fs.existsSync(p)) ?? '';
  }
}

if (!scenarioPath || !fs.existsSync(scenarioPath)) {
  // Default minimal response
  emit({ type: 'system', subtype: 'init', cwd: process.cwd(), session_id: sessionId, tools: [], model: 'fake-model', permissionMode: 'auto', claude_code_version: '0.0.0-fake', uuid: uid(), fast_mode_state: 'off' });
  emit({ type: 'assistant', message: { model: 'fake-model', id: 'msg_fake', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'fake-claude: no scenario' }], container: null, stop_reason: null, stop_sequence: null, stop_details: null, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, diagnostics: null, context_management: null }, session_id: sessionId, parent_tool_use_id: null, uuid: uid() });
  emit({ type: 'result', subtype: 'success', is_error: false, duration_ms: 100, duration_api_ms: 50, num_turns: 1, result: 'fake-claude: no scenario', stop_reason: 'end_turn', session_id: sessionId, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, modelUsage: {}, permission_denials: [], uuid: uid() });
  process.exit(0);
}

// Load and replay scenario
const lines = fs.readFileSync(scenarioPath, 'utf-8').trim().split('\n');
const rl = readline.createInterface({ input: process.stdin });
let lineIdx = 0;
let waitingForInput = false;

function rewriteSessionId(line: string): string {
  // Replace session_id in the line with our session_id
  return line.replace(/"session_id":"[^"]*"/g, `"session_id":"${sessionId}"`);
}

async function replayNext(): Promise<void> {
  while (lineIdx < lines.length) {
    const rawLine = lines[lineIdx]!;
    lineIdx++;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawLine) as Record<string, unknown>;
    } catch {
      continue;
    }

    // $await — pause and wait for stdin
    if (parsed['$await']) {
      waitingForInput = true;
      return;
    }

    const line = rewriteSessionId(rawLine);
    process.stdout.write(line + '\n');

    if (parsed['type'] === 'result') {
      // Small delay then exit
      setTimeout(() => process.exit(0), 50);
      return;
    }

    // Small delay between events
    await sleep(5);
  }

  // End of scenario
  process.exit(0);
}

rl.on('line', (_input) => {
  if (waitingForInput) {
    waitingForInput = false;
    replayNext();
  }
});

// Start replay
replayNext();

function emit(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function uid(): string {
  return 'fake-' + Math.random().toString(36).slice(2, 10);
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

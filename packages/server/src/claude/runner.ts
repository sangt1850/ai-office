import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import path from 'node:path';
import fs from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import type { AgentEvent } from '@ai-office/shared';
import { spawnClaude, killProcessTree } from '../platform/index.js';
import { loadConfig, getDataDir } from '../config.js';
import { parseStreamLine } from './parser.js';
import { eventBus } from '../event-bus.js';

export type PermissionJudge = (tool: string, input: unknown) => { behavior: 'allow' } | { behavior: 'deny'; message: string };

export interface RunnerOptions {
  sessionId?: string;
  resume?: string;
  cwd: string;
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  maxTurns?: number;
  systemPrompt?: string;
  disallowedTools?: string[];
  permissionJudge?: PermissionJudge;
  includePartial?: boolean;
  kind?: 'orch' | 'unit';
}

export interface OneshotOptions {
  prompt: string;
  cwd: string;
  model?: string;
  maxTurns?: number;
}

type RunnerState = 'idle' | 'running' | 'stopped';

export class ClaudeRunner {
  readonly sessionId: string;
  private child: ChildProcess | null = null;
  private state: RunnerState = 'idle';
  private pendingInjections: string[] = [];
  private transcriptPath: string;
  private transcriptFd: number | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly options: RunnerOptions;
  private lastEventTime = 0;
  private totalUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

  constructor(options: RunnerOptions) {
    this.sessionId = options.resume ?? options.sessionId ?? randomUUID();
    this.options = options;
    this.transcriptPath = path.join(getDataDir(), 'transcripts', `${this.sessionId}.jsonl`);
  }

  /** Start a stream session with the initial prompt. */
  async start(prompt: string): Promise<void> {
    if (this.state !== 'idle') throw new Error(`Runner ${this.sessionId} is ${this.state}`);

    const config = loadConfig();
    const args = this.buildArgs(config, prompt);

    // Debug: log args (excluding prompt body for brevity)
    const debugArgs = args.map((a, i) => args[i - 1] === '-p' ? '<prompt>' : (args[i - 1] === '--append-system-prompt' ? '<system-prompt>' : a));
    console.log(`[runner] start session=${this.sessionId} args=`, debugArgs.filter(a => a !== '<prompt>' && a !== '<system-prompt>').join(' '));
    console.log(`[runner] has systemPrompt=${!!this.options.systemPrompt}, effort=${this.options.effort}, disallowed=${this.options.disallowedTools?.join(',')}`);

    const { process: child } = spawnClaude(args, {
      cwd: this.options.cwd,
      configBin: config.claude.bin,
    });
    this.child = child;
    this.state = 'running';

    // Open transcript file
    fs.mkdirSync(path.dirname(this.transcriptPath), { recursive: true });
    this.transcriptFd = fs.openSync(this.transcriptPath, 'a');

    // IMPORTANT: Attach stdout reader FIRST (Windows pipe deadlock prevention)
    const rl = createInterface({ input: child.stdout! });
    rl.on('line', (line) => this.handleLine(line));

    child.stderr?.on('data', (chunk: Buffer) => {
      // Log stderr but don't treat as error
      const text = chunk.toString('utf-8').trim();
      if (text) {
        eventBus.emit(`runner:${this.sessionId}:stderr`, text);
      }
    });

    child.on('exit', (code, signal) => {
      this.state = 'stopped';
      this.cleanup();
      eventBus.emit(`runner:${this.sessionId}:exit`, { code, signal });
    });

    child.on('error', (err) => {
      this.state = 'stopped';
      this.cleanup();
      eventBus.emit(`runner:${this.sessionId}:error`, { error: err.message });
    });

    this.resetIdleTimer();
  }

  /** Send a user message to running session. */
  sendMessage(text: string): void {
    if (this.state !== 'running') return;

    if (this.isInTurn()) {
      // During a turn, queue for injection via hook
      this.pendingInjections.push(text);
    } else {
      this.writeStdin({
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text }] },
      });
      this.resetIdleTimer();
    }
  }

  /** Queue text for injection during next hook callback. */
  inject(text: string): void {
    this.pendingInjections.push(text);
  }

  /** Stop the runner (interrupt → grace → kill). */
  async stop(): Promise<void> {
    if (this.state !== 'running' || !this.child?.pid) return;

    // Try interrupt control request first
    this.writeStdin({
      type: 'control_request',
      request_id: randomUUID(),
      request: { subtype: 'interrupt' },
    });

    // Grace period: 5 seconds
    await new Promise<void>((resolve) => {
      const timer = setTimeout(async () => {
        if (this.child?.pid && this.state === 'running') {
          await killProcessTree(this.child.pid);
        }
        resolve();
      }, 5000);

      const unsub = eventBus.on(`runner:${this.sessionId}:exit`, () => {
        clearTimeout(timer);
        unsub();
        resolve();
      });
    });

    this.state = 'stopped';
    this.cleanup();
  }

  /** Is the process alive? */
  get alive(): boolean {
    return this.state === 'running' && this.child !== null;
  }

  /** Get accumulated usage. */
  get usage() {
    return { ...this.totalUsage };
  }

  // ----- Private -----

  private buildArgs(config: ReturnType<typeof loadConfig>, prompt: string): string[] {
    const args: string[] = ['-p', prompt];

    args.push('--output-format', 'stream-json');
    args.push('--verbose');

    if (this.options.includePartial) {
      args.push('--include-partial-messages');
    }

    if (this.options.resume) {
      args.push('--resume', this.options.resume);
    } else {
      args.push('--session-id', this.sessionId);
    }

    const model = this.options.model ?? config.claude.unitModel;
    args.push('--model', model);

    if (this.options.effort) {
      args.push('--effort', this.options.effort);
    }

    const maxTurns = this.options.maxTurns ?? config.task.maxTurns;
    args.push('--max-turns', String(maxTurns));

    if (this.options.systemPrompt) {
      args.push('--append-system-prompt', this.options.systemPrompt);
    }

    const disallowed = this.options.disallowedTools ?? ['AskUserQuestion'];
    if (disallowed.length > 0) {
      args.push('--disallowedTools', disallowed.join(','));
    }

    // Add any extra args from config
    args.push(...config.claude.extraArgs);

    return args;
  }

  private _inTurn = false;

  private isInTurn(): boolean {
    return this._inTurn;
  }

  private handleLine(line: string): void {
    this.lastEventTime = Date.now();
    this.resetIdleTimer();

    // Save raw to transcript
    if (this.transcriptFd !== null) {
      fs.writeSync(this.transcriptFd, line + '\n');
    }

    const event = parseStreamLine(line);
    if (!event) return;

    // Track turn state
    if (event.t === 'tool_use') {
      this._inTurn = true;
    } else if (event.t === 'result') {
      this._inTurn = false;
    }

    // Track usage from result
    if (event.t === 'result') {
      // Usage comes from the raw result event
      try {
        const raw = JSON.parse(line) as Record<string, unknown>;
        const usage = raw['usage'] as Record<string, unknown> | undefined;
        if (usage) {
          this.totalUsage.input += (usage['input_tokens'] as number) ?? 0;
          this.totalUsage.output += (usage['output_tokens'] as number) ?? 0;
          this.totalUsage.cacheRead += (usage['cache_read_input_tokens'] as number) ?? 0;
          this.totalUsage.cacheWrite += (usage['cache_creation_input_tokens'] as number) ?? 0;
        }
      } catch { /* ignore */ }
    }

    // Emit to EventBus
    eventBus.emit(`runner:${this.sessionId}:event`, event);

    // Broadcast for WS
    eventBus.emit('ws:broadcast', {
      type: 'task.event',
      sessionId: this.sessionId,
      event,
      at: new Date().toISOString(),
    });
  }

  private writeStdin(data: unknown): void {
    if (!this.child?.stdin?.writable) return;
    try {
      this.child.stdin.write(JSON.stringify(data) + '\n');
    } catch { /* pipe broken */ }
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const config = loadConfig();
    const idleMs = config.claude.idleKillMin * 60 * 1000;
    this.idleTimer = setTimeout(() => {
      if (this.state === 'running') {
        this.child?.stdin?.end();
        this.state = 'stopped';
        this.cleanup();
        eventBus.emit(`runner:${this.sessionId}:idle_killed`, {});
      }
    }, idleMs);
  }

  private cleanup(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.transcriptFd !== null) {
      fs.closeSync(this.transcriptFd);
      this.transcriptFd = null;
    }
  }
}

/** Run a oneshot command (single prompt, waits for result). */
export async function runOneshot(options: OneshotOptions): Promise<{ text: string; costUsd?: number }> {
  const config = loadConfig();
  const model = options.model ?? config.claude.oneshotModel;
  const maxTurns = options.maxTurns ?? 1;

  const args = [
    '-p', options.prompt,
    '--output-format', 'stream-json',
    '--verbose',
    '--model', model,
    '--max-turns', String(maxTurns),
    '--disallowedTools', 'AskUserQuestion',
  ];

  return new Promise((resolve, reject) => {
    const { process: child } = spawnClaude(args, {
      cwd: options.cwd,
      configBin: config.claude.bin,
    });

    let resultText = '';
    let costUsd: number | undefined;

    const rl = createInterface({ input: child.stdout! });
    rl.on('line', (line) => {
      const event = parseStreamLine(line);
      if (event?.t === 'result') {
        resultText = event.text;
        costUsd = event.costUsd;
      }
    });

    child.on('exit', (code) => {
      resolve({ text: resultText, costUsd });
    });

    child.on('error', (err) => {
      reject(err);
    });
  });
}

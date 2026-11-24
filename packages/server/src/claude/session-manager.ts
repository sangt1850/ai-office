import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@ai-office/shared';
import { ClaudeRunner, type RunnerOptions } from './runner.js';
import { eventBus } from '../event-bus.js';
import { getDb } from '../db/index.js';

/** Manages Claude sessions: start, resume, usage tracking, injection. */
export class SessionManager {
  private runners = new Map<string, ClaudeRunner>();

  /** Start a new stream session. */
  async startSession(options: RunnerOptions, prompt: string): Promise<ClaudeRunner> {
    const runner = new ClaudeRunner(options);

    // Track in DB
    const db = getDb();
    db.prepare(`INSERT INTO session (id, kind, thread_id, unit_id, model, state)
      VALUES (?, ?, ?, ?, ?, 'live')`).run(
      runner.sessionId,
      options.kind ?? 'unit',
      null,
      null,
      options.model ?? 'sonnet',
    );

    // Listen for events to update DB usage
    eventBus.on(`runner:${runner.sessionId}:event`, (e) => {
      const event = e as AgentEvent;
      if (event.t === 'result') {
        const usage = runner.usage;
        db.prepare(`INSERT INTO usage (id, session_id, role, model, input, output, cache_read, cache_write)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
          randomUUID(),
          runner.sessionId,
          options.kind ?? 'unit',
          options.model ?? 'sonnet',
          usage.input,
          usage.output,
          usage.cacheRead,
          usage.cacheWrite,
        );
      }

      if (event.t === 'rate_limit') {
        db.prepare(`INSERT INTO rate_limit (id, snapshot) VALUES (?, ?)`).run(
          randomUUID(),
          JSON.stringify(event.info),
        );
      }
    });

    eventBus.on(`runner:${runner.sessionId}:exit`, () => {
      db.prepare(`UPDATE session SET state = 'ended', ended_at = datetime('now') WHERE id = ?`).run(runner.sessionId);
      this.runners.delete(runner.sessionId);
    });

    this.runners.set(runner.sessionId, runner);
    await runner.start(prompt);
    return runner;
  }

  /** Get a running session. */
  getRunner(sessionId: string): ClaudeRunner | undefined {
    return this.runners.get(sessionId);
  }

  /** Inject text into a running session. */
  inject(sessionId: string, text: string): boolean {
    const runner = this.runners.get(sessionId);
    if (!runner?.alive) return false;
    runner.inject(text);
    return true;
  }

  /** Send a user message to a session. */
  sendMessage(sessionId: string, text: string): boolean {
    const runner = this.runners.get(sessionId);
    if (!runner?.alive) return false;
    runner.sendMessage(text);
    return true;
  }

  /** Stop a session. */
  async stop(sessionId: string): Promise<void> {
    const runner = this.runners.get(sessionId);
    if (runner) {
      await runner.stop();
    }
  }

  /** Stop all sessions (for shutdown). */
  async stopAll(): Promise<void> {
    const promises = [...this.runners.values()].map(r => r.stop());
    await Promise.all(promises);
  }

  /** List active session IDs. */
  activeSessions(): string[] {
    return [...this.runners.entries()]
      .filter(([, r]) => r.alive)
      .map(([id]) => id);
  }
}

export const sessionManager = new SessionManager();

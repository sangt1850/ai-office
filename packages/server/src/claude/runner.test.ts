import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resetConfig } from '../config.js';
import { ClaudeRunner, runOneshot } from './runner.js';
import { eventBus } from '../event-bus.js';
import type { AgentEvent } from '@ai-office/shared';

const testDataDir = path.resolve('./test-data-runner');
const fakeClaude = path.resolve(import.meta.dirname, '../../../../tools/fake-claude/src/index.ts');

beforeAll(() => {
  fs.mkdirSync(testDataDir, { recursive: true });
  process.env['AI_OFFICE_DATA_DIR'] = testDataDir;
  // Use tsx to run fake-claude
  process.env['CLAUDE_BIN'] = `node --import tsx/esm ${fakeClaude}`;
  resetConfig();
});

afterAll(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
  delete process.env['CLAUDE_BIN'];
});

describe('ClaudeRunner', () => {
  afterEach(() => {
    eventBus.removeAll();
  });

  it('should run a simple session and emit events', async () => {
    const fixturesDir = path.resolve(import.meta.dirname, '../../../../fixtures');
    const scenarioPath = path.join(fixturesDir, 'simple.jsonl');

    if (!fs.existsSync(scenarioPath)) {
      console.log('Skipping: simple.jsonl not found');
      return;
    }

    const runner = new ClaudeRunner({
      cwd: process.cwd(),
      sessionId: 'test-simple-001',
    });

    const events: AgentEvent[] = [];
    const unsub = eventBus.on(`runner:${runner.sessionId}:event`, (e) => {
      events.push(e as AgentEvent);
    });

    process.env['FAKE_CLAUDE_SCENARIO'] = scenarioPath;
    await runner.start('test');

    // Wait for process to finish
    await new Promise<void>((resolve) => {
      eventBus.on(`runner:${runner.sessionId}:exit`, () => resolve());
      // Safety timeout
      setTimeout(resolve, 10000);
    });

    unsub();
    delete process.env['FAKE_CLAUDE_SCENARIO'];

    expect(events.length).toBeGreaterThan(0);

    const initEvent = events.find(e => e.t === 'init');
    expect(initEvent).toBeDefined();

    const resultEvent = events.find(e => e.t === 'result');
    expect(resultEvent).toBeDefined();
    if (resultEvent?.t === 'result') {
      expect(resultEvent.ok).toBe(true);
    }
  }, 15000);

  it('should save transcript file', async () => {
    const fixturesDir = path.resolve(import.meta.dirname, '../../../../fixtures');
    const scenarioPath = path.join(fixturesDir, 'simple.jsonl');

    if (!fs.existsSync(scenarioPath)) {
      console.log('Skipping: simple.jsonl not found');
      return;
    }

    const sid = 'test-transcript-001';
    const runner = new ClaudeRunner({
      cwd: process.cwd(),
      sessionId: sid,
    });

    process.env['FAKE_CLAUDE_SCENARIO'] = scenarioPath;
    await runner.start('test');

    await new Promise<void>((resolve) => {
      eventBus.on(`runner:${runner.sessionId}:exit`, () => resolve());
      setTimeout(resolve, 10000);
    });

    delete process.env['FAKE_CLAUDE_SCENARIO'];

    const transcriptPath = path.join(testDataDir, 'transcripts', `${sid}.jsonl`);
    expect(fs.existsSync(transcriptPath)).toBe(true);
    const content = fs.readFileSync(transcriptPath, 'utf-8');
    expect(content.length).toBeGreaterThan(0);
  }, 15000);
});

describe('runOneshot', () => {
  it('should return text from oneshot', async () => {
    const result = await runOneshot({
      prompt: 'test',
      cwd: process.cwd(),
    });

    expect(result.text).toBeTruthy();
  }, 15000);
});

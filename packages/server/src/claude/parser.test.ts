import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseStreamLine } from './parser.js';

const fixturesDir = path.resolve(import.meta.dirname, '../../../../fixtures');

function parseFixture(name: string) {
  const filePath = path.join(fixturesDir, name);
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf-8').trim().split('\n');
  return lines.map(l => parseStreamLine(l)).filter(e => e !== null);
}

describe('parser', () => {
  it('should parse empty / invalid lines', () => {
    expect(parseStreamLine('')).toBeNull();
    expect(parseStreamLine('not json')).toBeNull();
    expect(parseStreamLine('{}')).toEqual({ t: 'unknown', raw: {} });
  });

  describe('simple fixture', () => {
    const events = parseFixture('simple.jsonl');

    it('should parse init event', () => {
      const init = events.find(e => e.t === 'init');
      expect(init).toBeDefined();
      if (init?.t === 'init') {
        expect(init.sessionId).toBeTruthy();
        expect(init.model).toContain('claude');
        expect(init.tools.length).toBeGreaterThan(0);
      }
    });

    it('should parse text event', () => {
      const text = events.find(e => e.t === 'text');
      expect(text).toBeDefined();
      if (text?.t === 'text') {
        expect(text.text).toContain('hello world');
      }
    });

    it('should parse rate_limit event', () => {
      const rl = events.find(e => e.t === 'rate_limit');
      expect(rl).toBeDefined();
      if (rl?.t === 'rate_limit') {
        expect(rl.info.status).toBe('allowed');
      }
    });

    it('should parse result event', () => {
      const result = events.find(e => e.t === 'result');
      expect(result).toBeDefined();
      if (result?.t === 'result') {
        expect(result.ok).toBe(true);
        expect(result.turns).toBe(1);
        expect(result.ms).toBeGreaterThan(0);
        expect(result.sessionId).toBeTruthy();
      }
    });

    it('should parse hook_callback events', () => {
      const hooks = events.filter(e => e.t === 'hook_callback');
      expect(hooks.length).toBeGreaterThan(0);
    });
  });

  describe('tools fixture', () => {
    const events = parseFixture('tools.jsonl');

    it('should parse tool_use and tool_result', () => {
      const toolUse = events.find(e => e.t === 'tool_use');
      expect(toolUse).toBeDefined();
      if (toolUse?.t === 'tool_use') {
        expect(toolUse.name).toBeTruthy();
        expect(toolUse.id).toBeTruthy();
      }

      const toolResult = events.find(e => e.t === 'tool_result');
      expect(toolResult).toBeDefined();
      if (toolResult?.t === 'tool_result') {
        expect(toolResult.id).toBeTruthy();
      }
    });

    it('should parse thinking event', () => {
      const thinking = events.find(e => e.t === 'thinking');
      // thinking may or may not be present depending on model
      if (thinking) {
        expect(thinking.t).toBe('thinking');
      }
    });
  });

  describe('partial fixture', () => {
    const events = parseFixture('partial.jsonl');

    it('should parse text_delta events', () => {
      const deltas = events.filter(e => e.t === 'text_delta');
      expect(deltas.length).toBeGreaterThan(0);
      if (deltas[0]?.t === 'text_delta') {
        expect(typeof deltas[0].text).toBe('string');
      }
    });
  });

  describe('resume fixtures', () => {
    it('should parse turn1 and turn2', () => {
      const turn1 = parseFixture('resume-turn1.jsonl');
      const turn2 = parseFixture('resume-turn2.jsonl');

      const result1 = turn1.find(e => e.t === 'result');
      const result2 = turn2.find(e => e.t === 'result');

      expect(result1).toBeDefined();
      expect(result2).toBeDefined();

      // Both should have same session id
      if (result1?.t === 'result' && result2?.t === 'result') {
        expect(result1.sessionId).toBeTruthy();
        expect(result2.sessionId).toBe(result1.sessionId);
      }
    });
  });
});

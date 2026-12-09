// Generates sample.jsonl: a synthetic transcript with the shapes observed in Claude Code 2.1.332
// (see docs/poc.md). No real content. Run: node fixtures/transcripts/make-sample.mjs
import fs from 'node:fs';
import path from 'node:path';

const S = '11111111-2222-4333-8444-555555555555';
const t = (s) => `2026-11-26T01:00:${String(s).padStart(2, '0')}.000Z`;
const base = { sessionId: S, cwd: 'C:\\work\\shop', version: '2.1.332', userType: 'external', isSidechain: false };
const usage = (i, o) => ({ input_tokens: i, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: o });
const lines = [
  { type: 'last-prompt', sessionId: S, leafUuid: 'x' },
  { type: 'mode', sessionId: S, mode: 'normal' },
  { ...base, type: 'user', timestamp: t(0), isMeta: true, message: { role: 'user', content: 'meta' } },
  { ...base, type: 'user', timestamp: t(1), message: { role: 'user', content: '회원 탈퇴 기능 추가해줘' } },
  { ...base, type: 'assistant', timestamp: t(2), message: { id: 'msg_1', model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'thinking', thinking: '...', signature: 's' }], usage: usage(10, 5) } },
  { ...base, type: 'assistant', timestamp: t(3), message: { id: 'msg_1', model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'text', text: 'api부터 보겠습니다.' }], usage: usage(10, 20) } },
  { ...base, type: 'assistant', timestamp: t(4), message: { id: 'msg_2', model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_read1', name: 'Read', input: { file_path: 'C:\\work\\shop\\api\\Member.java' } }], usage: usage(20, 10) } },
  { ...base, type: 'user', timestamp: t(5), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_read1', content: 'class Member {}' }] }, toolUseResult: { type: 'text' } },
  { ...base, type: 'assistant', timestamp: t(6), message: { id: 'msg_3', model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_read2', name: 'Read', input: { file_path: 'C:\\work\\shop\\api\\Member.java' } }], usage: usage(5, 5) } },
  { ...base, type: 'user', timestamp: t(7), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_read2', content: 'class Member {}' }] } },
  { ...base, type: 'assistant', timestamp: t(8), message: { id: 'msg_4', model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_bash', name: 'Bash', input: { command: 'npm install', description: 'install' } }], usage: usage(5, 5) } },
  { ...base, type: 'user', timestamp: t(10), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_bash', is_error: true, content: 'npm ERR! use pnpm' }] } },
  { ...base, type: 'assistant', timestamp: t(11), message: { id: 'msg_5', model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_push', name: 'Bash', input: { command: 'git push origin main' } }], usage: usage(5, 5) } },
  { ...base, type: 'user', timestamp: t(12), toolDenialKind: 'permission-rule', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_push', is_error: true, content: 'Permission to use Bash with command git push origin main has been denied.' }] } },
  { ...base, type: 'assistant', timestamp: t(13), message: { id: 'msg_6', model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_agent', name: 'Agent', input: { subagent_type: 'web', description: '탈퇴 버튼', prompt: '...' } }], usage: usage(5, 5) } },
  { ...base, type: 'user', timestamp: t(20), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_agent', content: [{ type: 'text', text: '버튼 추가 완료' }] }] } },
  { ...base, type: 'assistant', timestamp: t(21), message: { id: 'msg_7', model: 'claude-sonnet-4-6', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_skill', name: 'Skill', input: { skill: 'commit-msg' } }], usage: usage(5, 5) } },
  { ...base, type: 'user', timestamp: t(22), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_skill', content: 'ok' }] } },
  { ...base, type: 'system', subtype: 'stop_hook_summary', timestamp: t(23), preventedContinuation: true, hookCount: 1 },
  { ...base, type: 'system', subtype: 'compact_boundary', timestamp: t(24), content: 'Conversation compacted', compactMetadata: {} },
  { ...base, type: 'user', timestamp: t(25), isCompactSummary: true, message: { role: 'user', content: 'summary of earlier conversation' } },
  { ...base, type: 'system', subtype: 'turn_duration', timestamp: t(26), durationMs: 25000 },
  { ...base, type: 'user', timestamp: t(30), message: { role: 'user', content: [{ type: 'text', text: '그거 말고 pnpm 써' }] } },
  { ...base, type: 'system', subtype: 'api_error', timestamp: t(31), error: 'overloaded' },
  { ...base, type: 'brand-new-type', timestamp: t(32) },
  'not json',
];
fs.writeFileSync(path.join(import.meta.dirname, 'sample.jsonl'), lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
console.log('ok');

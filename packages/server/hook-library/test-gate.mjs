#!/usr/bin/env node
// aioffice:test-gate — Stop: when the working tree has changes, run the tests; if they fail,
// keep Claude working ({"decision":"block"}). Never blocks twice in a row (stop_hook_active).
// Usage: node test-gate.mjs aioffice:test-gate -- <command>
import { readInput, allow, run, tail, report, configuredCommand } from './lib.mjs';

const input = await readInput();
const cmd = configuredCommand();
if (!cmd || input.stop_hook_active === true) allow();

const cwd = input.cwd || process.cwd();
const status = run('git status --porcelain', cwd, 15000);
if (status.code === 0 && !status.output.trim()) allow(); // nothing changed this session

const r = run(cmd, cwd, 600000);
if (r.code === 0) allow();
await report('test-gate', `${cmd} 실패`);
process.stdout.write(JSON.stringify({
  decision: 'block',
  reason: `AI Office 테스트 게이트: \`${cmd}\`가 실패했습니다 (exit ${r.code}). 끝내기 전에 고쳐 주세요.\n${tail(r.output, 40)}`,
}));
process.exit(0);

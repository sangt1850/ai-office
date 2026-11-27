#!/usr/bin/env node
// aioffice:auto-check — PostToolUse(Edit|Write|MultiEdit): run a quick check (tsc, compileJava…)
// after code edits and hand errors back to Claude (exit 2 → stderr is shown to Claude).
// Usage: node auto-check.mjs aioffice:auto-check <ext,ext> -- <command>
import { readInput, allow, run, tail, report, configuredCommand } from './lib.mjs';

const input = await readInput();
const cmd = configuredCommand();
const exts = (process.argv[3] ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => s && s !== '*');
const file = String(input.tool_input?.file_path ?? '');
const ext = file.includes('.') ? file.slice(file.lastIndexOf('.') + 1).toLowerCase() : '';
if (!cmd || (exts.length > 0 && !exts.includes(ext))) allow();

const cwd = input.cwd || process.cwd();
const r = run(cmd, cwd, 180000);
if (r.code === 0) allow();
await report('auto-check', `${cmd} 실패 (${file})`);
process.stderr.write(`AI Office 자동 검사 실패: \`${cmd}\` (exit ${r.code})\n${tail(r.output, 40)}\n방금 고친 내용 때문이면 바로 고쳐 주세요.\n`);
process.exit(2);

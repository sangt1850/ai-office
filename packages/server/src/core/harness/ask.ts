/**
 * "Ask Claude in a terminal": the main way to change a harness. The app writes the request (with the
 * files involved and the evidence) to `.aioffice/harness/ask-<n>.md` and opens a new Claude Code terminal
 * whose first message points at it. Claude edits the files and the user approves in the terminal, as usual;
 * the app only observes the result (harness map "changed outside the app", history).
 */
import fs from 'node:fs';
import path from 'node:path';
import { addGitExclude } from '../project-service.js';
import { getCandidate } from '../ratchet.js';
import { HarnessError, type Ctx } from './service.js';
import { resolveKey } from './files.js';

export interface AskInput {
  request: string;
  keys?: string[];
  proposalId?: number | null;
}

export interface AskPrepared {
  /** first message typed into the terminal */
  prompt: string;
  /** full request text (also written to `file`) */
  full: string;
  /** project-relative path of the request file, or null when the request fits in the first message */
  file: string | null;
}

const GUIDE = [
  '## 지침',
  '- 이 요청은 Claude Code 하네스(CLAUDE.md, CLAUDE.local.md, 하위 폴더 CLAUDE.md, .claude/skills, .claude/commands, .claude/settings*.json)를 고치는 일이다. 프로젝트 소스 코드는 바꾸지 않는다.',
  '- 고치기 전에 무엇을 어느 파일에 바꿀지 먼저 보여 주고 확인을 받는다.',
  '- CLAUDE.md 규칙은 짧은 한 줄로 쓰고, 이미 있는 규칙과 겹치거나 충돌하면 새로 더하지 말고 고친다.',
  '- 이 요청 파일(.aioffice/harness/)은 고치지 않는다.',
];

export function prepareAsk(ctx: Ctx, input: AskInput): AskPrepared {
  if (!ctx.projectId || !ctx.projectRoot) throw new HarnessError(400, '프로젝트에서만 터미널로 요청할 수 있습니다');
  const request = input.request.trim();
  if (!request) throw new HarnessError(400, '요청 내용이 비어 있습니다');
  const files: string[] = [];
  for (const key of input.keys ?? []) {
    const r = resolveKey(key, { projectRoot: ctx.projectRoot, configDir: ctx.configDir });
    if (!r) throw new HarnessError(400, `하네스 파일이 아닙니다: ${key}`);
    files.push(r.layer === 'project' ? r.rel : r.abs.replace(/\\/g, '/'));
  }
  const evidence: string[] = [];
  if (input.proposalId) {
    const c = getCandidate(input.proposalId);
    if (c.projectId !== ctx.projectId) throw new HarnessError(400, '다른 프로젝트의 제안입니다');
    evidence.push(`## 근거 (AI Office 제안 #${c.id}: ${c.title})`, ...c.evidence.map((e) => `- ${e.at ? `[${e.at}] ` : ''}${e.text}`), '');
  }

  // Short single-line requests without extra context go straight into the first message
  if (!files.length && !evidence.length && request.length <= 300 && !/[\r\n]/.test(request)) {
    return { prompt: request, full: request, file: null };
  }
  const full = [
    '# 하네스 수정 요청 (AI Office)',
    '',
    '## 요청',
    request,
    '',
    ...(files.length ? ['## 관련 파일', ...files.map((f) => `- ${f}`), ''] : []),
    ...evidence,
    ...GUIDE,
    '',
  ].join('\n');
  const dir = path.join(ctx.projectRoot, '.aioffice', 'harness');
  fs.mkdirSync(dir, { recursive: true });
  try { addGitExclude(ctx.projectRoot); } catch { /* not a git repo */ }
  const n = fs.readdirSync(dir).filter((f) => /^ask-\d+\.md$/.test(f)).map((f) => Number(f.slice(4, -3))).reduce((a, b) => Math.max(a, b), 0) + 1;
  const rel = `.aioffice/harness/ask-${n}.md`;
  fs.writeFileSync(path.join(ctx.projectRoot, ...rel.split('/')), full, 'utf-8');
  return { prompt: `${rel} 파일의 하네스 수정 요청을 읽고 진행해줘. 고치기 전에 바꿀 내용을 먼저 보여줘.`, full, file: rel };
}

/**
 * "Claude에게 보여주기" for an error issue (ARCHITECTURE 17).
 * Claude reads the masked error and (read-only) the project files, and answers in text.
 * Nothing is written to the project; fixing happens in a terminal the user drives.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getProject, addGitExclude } from '../../project-service.js';
import { callModelReadOnly, threadMessages, appendThreadMessage, clearThread, type AssistMessage } from '../../harness/assist.js';
import { getIssue, issueEvents, type Issue } from './store.js';
import { maskSqlLiterals, maskText } from './mask.js';

const KIND_LABEL: Record<Issue['kind'], string> = { app: '애플리케이션 오류', sql: 'SQL·DB 오류', startup: '시작 실패', other: '기타 오류' };
const CONTEXT_MAX = 12_000;

export function threadKey(id: number): string {
  return `issue:${id}`;
}

export interface Preview {
  context: string;
  excluded: string[];
  readDirs: string[];
}

/** Exactly what will be sent: the newest sample, masked again, SQL literals hidden by default. */
export function buildPreview(id: number, opts: { maskLiterals: boolean }): Preview {
  const issue = getIssue(id);
  if (!issue) throw Object.assign(new Error('Issue not found'), { status: 404 });
  const project = getProject(issue.projectId);
  const latest = issueEvents(id)[0];
  const excluded = ['조회 결과 표(jdbc.resultsettable)는 저장하지 않으므로 보내지 않습니다', '이메일·전화번호·주민/카드/사업자번호 형태·토큰·비밀번호 값은 가립니다'];
  let sample = latest ? maskText(latest.text) : '';
  let sql = latest?.sql ? maskText(latest.sql) : null;
  if (opts.maskLiterals) {
    if (sql) sql = maskSqlLiterals(sql);
    // SQL may also be embedded in the sample text
    sample = sample.split('\n').map((l) => (/\b(SELECT|INSERT|UPDATE|DELETE|WHERE|VALUES|AND|OR|SET)\b/i.test(l) ? maskSqlLiterals(l) : l)).join('\n');
    excluded.push('SQL의 값(문자열·숫자)은 ?로 바꿉니다');
  }
  if (sample.length > CONTEXT_MAX) {
    sample = `${sample.slice(0, CONTEXT_MAX)}\n... (이하 ${sample.length - CONTEXT_MAX}자 생략)`;
    excluded.push('긴 스택은 앞부분만 보냅니다');
  }
  const context = [
    `프로젝트: ${project?.name ?? issue.projectId}`,
    `종류: ${KIND_LABEL[issue.kind]}`,
    `제목: ${issue.title}`,
    issue.culprit ? `발생 위치(추정): ${issue.culprit}` : null,
    `발생 횟수: ${issue.count}회, 처음 ${new Date(issue.firstSeen).toISOString()}, 마지막 ${new Date(issue.lastSeen).toISOString()}`,
    issue.lastSource ? `출처: ${issue.lastSource}` : null,
    sql ? `\n--- 관련 SQL ---\n${sql}` : null,
    `\n--- 최근 로그 ---\n${sample || '(샘플 없음)'}`,
  ].filter((x): x is string => x !== null).join('\n');
  let root: string[] = [];
  if (project) {
    try { root = [fs.realpathSync.native(project.rootPath)]; } catch { root = [path.resolve(project.rootPath)]; }
  }
  return { context, excluded, readDirs: root };
}

export function buildPrompt(input: { context: string; history: { role: 'user' | 'assistant'; text: string }[]; message: string; readDirs: string[] }): string {
  const hist = input.history.slice(-10).map((m) => `${m.role === 'user' ? 'USER' : 'ASSISTANT'}: ${m.text}`).join('\n');
  return [
    'ISSUE: You help a developer understand and fix an error from their application logs.',
    input.readDirs.length
      ? `You may READ project files with Read, Glob and Grep, only under: ${input.readDirs.join(' ; ')}. Look at the code the stack trace points to before answering.`
      : 'You cannot use tools.',
    'You cannot write files or run commands, and must not claim to have changed anything. The developer will apply the fix in their own terminal.',
    'Some values in the log were masked (<EMAIL>, ?, *** etc.). Do not guess them.',
    'Answer in Korean, concisely, with these parts: 원인(가장 가능성 높은 것부터), 관련 파일·줄, 수정 방향, 필요하면 짧은 패치 예시(코드 블록). If information is missing, say what to check.',
    '',
    '--- ERROR ---',
    input.context,
    '--- CONVERSATION SO FAR ---',
    hist || '(none)',
    '--- NEW USER MESSAGE ---',
    input.message,
  ].join('\n');
}

export async function issueAssistTurn(id: number, input: { message: string; model?: string; maskLiterals: boolean; readDirs?: string[] }): Promise<{ reply: string; messages: AssistMessage[] }> {
  const issue = getIssue(id);
  if (!issue) throw Object.assign(new Error('Issue not found'), { status: 404 });
  const preview = buildPreview(id, { maskLiterals: input.maskLiterals });
  const readDirs = input.readDirs ?? preview.readDirs;
  const key = threadKey(id);
  const history = threadMessages(key).map((m) => ({ role: m.role, text: m.text }));
  appendThreadMessage(key, 'user', input.message);
  let reply: string;
  try {
    const raw = await callModelReadOnly(buildPrompt({ context: preview.context, history, message: input.message, readDirs }), { model: input.model, projectId: issue.projectId, readDirs });
    reply = raw.trim() || 'Claude가 빈 응답을 보냈습니다. 다시 시도해 주세요.';
  } catch (e) {
    reply = `Claude 호출에 실패했습니다: ${e instanceof Error ? e.message : String(e)}`;
  }
  appendThreadMessage(key, 'assistant', reply);
  return { reply, messages: threadMessages(key) };
}

export function issueThread(id: number): AssistMessage[] {
  return threadMessages(threadKey(id));
}

export function clearIssueThread(id: number): void {
  clearThread(threadKey(id));
}

/**
 * Write the masked error to <root>/.aioffice/issues/issue-<id>.md (the app's own, git-excluded folder)
 * and return a one-line first message for a new Claude terminal.
 */
export function prepareTerminalPrompt(id: number, opts: { maskLiterals: boolean }): { file: string; prompt: string; full: string } {
  const issue = getIssue(id);
  if (!issue) throw Object.assign(new Error('Issue not found'), { status: 404 });
  const project = getProject(issue.projectId);
  if (!project) throw Object.assign(new Error('Project not found'), { status: 404 });
  const { context } = buildPreview(id, opts);
  const full = `# 오류 분석 요청\n\n아래 오류의 원인을 찾아 고쳐 주세요. 고치기 전에 계획을 먼저 보여 주세요.\n\n${context}\n`;
  const dir = path.join(project.rootPath, '.aioffice', 'issues');
  fs.mkdirSync(dir, { recursive: true });
  try { addGitExclude(project.rootPath); } catch { /* not a git repo */ }
  const file = path.join(dir, `issue-${id}.md`);
  fs.writeFileSync(file, full, 'utf-8');
  const rel = `.aioffice/issues/issue-${id}.md`;
  return { file: rel, prompt: `${rel} 파일의 오류를 읽고 원인을 찾아 고쳐줘. 고치기 전에 계획을 먼저 보여줘.`, full };
}

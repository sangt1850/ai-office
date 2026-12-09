import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from './frontmatter.js';
import type { HarnessKind } from './files.js';

export interface Issue {
  level: 'error' | 'warn';
  message: string;
  /** 1-based line, when known */
  line: number | null;
}

export const MEMORY_LINE_WARN = 200;
export const MEMORY_TOKEN_WARN = 4000;

/** Rough token estimate: ~4 chars per token for ASCII, ~1.5 for Hangul/CJK. */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let wide = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++;
    else wide++;
  }
  return Math.round(ascii / 4 + wide / 1.5);
}

/** Collect npm-style scripts from package.json files in the project root and its direct children. */
export function collectScripts(root: string): { scripts: Set<string>; hasGradlew: boolean; hasMvnw: boolean } {
  const scripts = new Set<string>();
  const dirs = [root];
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') {
        dirs.push(path.join(root, e.name));
        try {
          for (const e2 of fs.readdirSync(path.join(root, e.name), { withFileTypes: true })) {
            if (e2.isDirectory() && !e2.name.startsWith('.') && e2.name !== 'node_modules') dirs.push(path.join(root, e.name, e2.name));
          }
        } catch { /* unreadable */ }
      }
    }
  } catch { /* unreadable */ }
  let hasGradlew = false;
  let hasMvnw = false;
  for (const d of dirs) {
    const pkg = path.join(d, 'package.json');
    if (fs.existsSync(pkg)) {
      try {
        const j = JSON.parse(fs.readFileSync(pkg, 'utf-8')) as { scripts?: Record<string, unknown> };
        for (const k of Object.keys(j.scripts ?? {})) scripts.add(k);
      } catch { /* invalid package.json */ }
    }
    if (fs.existsSync(path.join(d, 'gradlew')) || fs.existsSync(path.join(d, 'gradlew.bat'))) hasGradlew = true;
    if (fs.existsSync(path.join(d, 'mvnw')) || fs.existsSync(path.join(d, 'mvnw.cmd'))) hasMvnw = true;
  }
  return { scripts, hasGradlew, hasMvnw };
}

const PM_BUILTINS = new Set(['install', 'i', 'add', 'remove', 'rm', 'update', 'up', 'exec', 'dlx', 'x', 'create', 'init', 'run', 'ci', 'link', 'outdated', 'why', 'list', 'ls', 'publish', 'audit', 'store', 'prune', 'rebuild', 'config', 'help', 'version', '-v', '--version', 'install-test']);

export function validateMemory(text: string, projectRoot: string | null): Issue[] {
  const issues: Issue[] = [];
  const lines = text.split(/\r?\n/);
  const count = lines.length - (text.endsWith('\n') ? 1 : 0);
  if (count > MEMORY_LINE_WARN) issues.push({ level: 'warn', message: `${count}줄입니다. 매 세션 통째로 읽히니 ${MEMORY_LINE_WARN}줄 이하로 줄이는 것을 권장합니다`, line: null });
  const tokens = estimateTokens(text);
  if (tokens > MEMORY_TOKEN_WARN) issues.push({ level: 'warn', message: `약 ${tokens}토큰입니다. 매 세션 이만큼 사용합니다`, line: null });
  if (!projectRoot) return issues;

  const { scripts, hasGradlew, hasMvnw } = collectScripts(projectRoot);
  let inFence = false;
  lines.forEach((ln, idx) => {
    if (/^\s*```/.test(ln)) inFence = !inFence;
    const lineNo = idx + 1;
    const re = /\b(npm run|pnpm run|yarn run|pnpm|yarn|npm)\s+([A-Za-z0-9:_-]+)/g;
    let m: RegExpExecArray | null;
    const seen = new Set<string>();
    while ((m = re.exec(ln))) {
      const tool = m[1]!;
      const name = m[2]!;
      if (seen.has(name)) continue;
      seen.add(name);
      const isRun = tool.endsWith(' run');
      if (!isRun && PM_BUILTINS.has(name) && !scripts.has(name)) continue;
      if (!isRun && tool === 'npm') continue; // `npm <x>` are builtins
      if (!scripts.has(name)) {
        issues.push({ level: 'warn', message: `\`${m[0]}\`: package.json scripts에 "${name}"이(가) 없습니다`, line: lineNo });
      }
    }
    if (/\.\/gradlew\b|gradlew\.bat\b/.test(ln) && !hasGradlew) issues.push({ level: 'warn', message: 'gradlew가 프로젝트에 없습니다', line: lineNo });
    if (/\.\/mvnw\b/.test(ln) && !hasMvnw) issues.push({ level: 'warn', message: 'mvnw가 프로젝트에 없습니다', line: lineNo });
  });
  void inFence;
  return issues;
}

export function validateSkill(text: string, dirName: string | null): Issue[] {
  const issues: Issue[] = [];
  const fm = parseFrontmatter(text);
  if (fm.error) { issues.push({ level: 'error', message: fm.error, line: 1 }); return issues; }
  const name = fm.data['name'];
  if (name !== undefined && (typeof name !== 'string' || /[<>]/.test(name))) issues.push({ level: 'error', message: 'name에 < > 문자를 쓸 수 없습니다', line: 1 });
  if (typeof name === 'string' && dirName && name !== dirName) issues.push({ level: 'warn', message: `name("${name}")과 폴더 이름("${dirName}")이 다릅니다`, line: 1 });
  if (typeof fm.data['description'] !== 'string' || !(fm.data['description'] as string).trim()) {
    issues.push({ level: 'warn', message: 'description이 없으면 Claude가 언제 이 스킬을 쓸지 판단하기 어렵습니다', line: 1 });
  }
  if (!fm.body.trim()) issues.push({ level: 'warn', message: '절차(본문)가 비어 있습니다', line: null });
  return issues;
}

/** Commands: frontmatter is optional (description, argument-hint, allowed-tools, model); the body is the prompt. */
export function validateCommand(text: string): Issue[] {
  const fm = parseFrontmatter(text);
  if (fm.error) return [{ level: 'error', message: fm.error, line: 1 }];
  return fm.body.trim() ? [] : [{ level: 'warn', message: '내용(프롬프트)이 비어 있습니다', line: null }];
}

/** Extract hook commands from settings for existence checks. */
export function validateSettings(text: string): Issue[] {
  if (!text.trim()) return [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    const msg = (err as Error).message;
    const pos = /position (\d+)/.exec(msg);
    const line = pos ? text.slice(0, Number(pos[1])).split('\n').length : null;
    return [{ level: 'error', message: `JSON 오류: ${msg}`, line }];
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [{ level: 'error', message: 'JSON 객체여야 합니다', line: 1 }];
  const issues: Issue[] = [];
  const d = data as Record<string, unknown>;
  const perms = d['permissions'];
  if (perms !== undefined) {
    if (!perms || typeof perms !== 'object' || Array.isArray(perms)) issues.push({ level: 'error', message: 'permissions는 객체여야 합니다', line: null });
    else for (const k of ['allow', 'deny', 'ask']) {
      const v = (perms as Record<string, unknown>)[k];
      if (v !== undefined && (!Array.isArray(v) || v.some((x) => typeof x !== 'string'))) issues.push({ level: 'error', message: `permissions.${k}는 문자열 목록이어야 합니다`, line: null });
    }
  }
  const hooks = d['hooks'];
  if (hooks && typeof hooks === 'object' && !Array.isArray(hooks)) {
    for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
      if (!Array.isArray(groups)) { issues.push({ level: 'error', message: `hooks.${event}는 목록이어야 합니다`, line: null }); continue; }
      for (const g of groups as Array<Record<string, unknown>>) {
        for (const h of (Array.isArray(g['hooks']) ? g['hooks'] : []) as Array<Record<string, unknown>>) {
          const cmd = h['command'];
          if (typeof cmd !== 'string') continue;
          const m = /^\s*node\s+"([^"]+)"|^\s*node\s+(\S+)/.exec(cmd);
          const script = m ? (m[1] ?? m[2]) : null;
          if (script && !script.includes('$') && path.isAbsolute(script) && !fs.existsSync(script)) {
            issues.push({ level: 'error', message: `${event} 훅의 스크립트가 없습니다: ${script}`, line: null });
          }
        }
      }
    }
  }
  return issues;
}

export function validateFile(kind: HarnessKind, text: string, opts: { projectRoot: string | null; name: string | null }): Issue[] {
  switch (kind) {
    case 'memory': return validateMemory(text, opts.projectRoot);
    case 'skill': return validateSkill(text, opts.name);
    case 'skill-file': return [];
    case 'command': return validateCommand(text);
    case 'settings':
    case 'mcp': return validateSettings(text);
  }
}

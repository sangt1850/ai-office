/**
 * Bootstrap: propose a starter harness for a project (never writes; the UI
 * applies selected files through the normal diff → approve → write path).
 */
import fs from 'node:fs';
import path from 'node:path';
import { scanUnitsFromDir, type UnitCandidate } from './unit-scanner.js';
import { getProject } from './project-service.js';
import { readText, hashText } from './harness/files.js';
import { detectDefaults } from './hook-library.js';

export interface BootstrapCommand { unit: string; label: string; command: string }

export interface BootstrapFile {
  key: string;
  rel: string;
  scope: 'team' | 'personal';
  exists: boolean;
  before: string;
  after: string;
  hash: string;
  reason: string;
  checked: boolean;
}

export interface BootstrapPlan {
  units: Array<{ name: string; path: string; rel: string; stack: string | null }>;
  commands: BootstrapCommand[];
  files: BootstrapFile[];
  hooks: { autoCheck: { command: string; exts: string } | null; testGate: string | null };
  mode: 'personal' | 'team';
}

function readScripts(dir: string): Record<string, string> {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8')) as { scripts?: Record<string, unknown> };
    return Object.fromEntries(Object.entries(j.scripts ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch {
    return {};
  }
}

function pmFor(root: string, dir: string): 'pnpm' | 'yarn' | 'npm' {
  for (const d of [dir, root]) {
    if (fs.existsSync(path.join(d, 'pnpm-lock.yaml'))) return 'pnpm';
    if (fs.existsSync(path.join(d, 'yarn.lock'))) return 'yarn';
  }
  return 'npm';
}

const INTERESTING = ['dev', 'build', 'test', 'lint', 'typecheck', 'format'];

export function collectCommands(root: string, units: UnitCandidate[]): BootstrapCommand[] {
  const out: BootstrapCommand[] = [];
  const dirs = units.length ? units.map((u) => ({ name: u.name, dir: u.path })) : [{ name: path.basename(root), dir: root }];
  const gw = process.platform === 'win32' ? 'gradlew' : './gradlew';
  for (const { name, dir } of dirs) {
    const scripts = readScripts(dir);
    const pm = pmFor(root, dir);
    for (const s of INTERESTING) {
      if (scripts[s]) out.push({ unit: name, label: s, command: pm === 'npm' ? (s === 'test' ? 'npm test' : `npm run ${s}`) : `${pm} ${s}` });
    }
    if (fs.existsSync(path.join(dir, 'gradlew')) || fs.existsSync(path.join(dir, 'gradlew.bat'))) {
      out.push({ unit: name, label: 'compile', command: `${gw} compileJava` }, { unit: name, label: 'test', command: `${gw} test` });
    }
  }
  return out;
}

const STACK_LABEL: Record<string, string> = { react: 'React', vue: 'Vue', next: 'Next.js', nuxt: 'Nuxt', svelte: 'Svelte', 'node-server': 'Node 서버', node: 'Node', java: 'Java/Spring', kotlin: 'Kotlin', rust: 'Rust', go: 'Go', python: 'Python' };

export function memoryTemplate(name: string, units: BootstrapPlan['units'], commands: BootstrapCommand[]): string {
  const lines: string[] = [`# ${name}`, '', '(이 프로젝트가 무엇인지 한 줄로 적어 주세요)', ''];
  if (units.length) {
    lines.push('## 구조');
    for (const u of units) lines.push(`- ${u.rel || '.'}  ${u.stack ? STACK_LABEL[u.stack] ?? u.stack : ''}`.trimEnd());
    lines.push('');
  }
  if (commands.length) {
    lines.push('## 명령');
    const byUnit = new Map<string, string[]>();
    for (const c of commands) byUnit.set(c.unit, [...(byUnit.get(c.unit) ?? []), c.command]);
    for (const [u, cmds] of byUnit) lines.push(byUnit.size > 1 ? `- ${u}: ${cmds.join(', ')}` : `- ${cmds.join(', ')}`);
    lines.push('');
  }
  lines.push('## 규칙', '- (프로젝트 규칙을 한 줄씩 적어 주세요)', '');
  return lines.slice(0, 60).join('\n');
}

export const DEFAULT_DENY = [
  'Read(./.env)',
  'Read(./.env.*)',
  'Read(./**/*.pem)',
  'Read(./**/*.key)',
  'Bash(git push:*)',
];

function mergeDeny(text: string, rules: string[]): string | null {
  let data: Record<string, unknown> = {};
  if (text.trim()) {
    try { data = JSON.parse(text) as Record<string, unknown>; } catch { return null; }
  }
  const perms = { ...((data['permissions'] as Record<string, unknown> | undefined) ?? {}) };
  const deny = Array.isArray(perms['deny']) ? [...(perms['deny'] as string[])] : [];
  let changed = false;
  for (const r of rules) if (!deny.includes(r)) { deny.push(r); changed = true; }
  if (!changed) return text;
  perms['deny'] = deny;
  return JSON.stringify({ ...data, permissions: perms }, null, 2) + '\n';
}

export function buildPlan(projectId: string): BootstrapPlan {
  const p = getProject(projectId);
  if (!p) throw new Error('Project not found');
  const root = p.rootPath;
  const scanned = scanUnitsFromDir(root).filter((u) => u.kind !== 'docs');
  const units = scanned.map((u) => ({ name: u.name, path: u.path, rel: path.relative(root, u.path).replace(/\\/g, '/'), stack: u.stack ?? null }));
  const subApps = units.filter((u) => u.rel && u.rel !== '.');
  const commands = collectCommands(root, scanned);
  const files: BootstrapFile[] = [];
  const personal = p.harnessMode === 'personal';

  const add = (rel: string, scope: 'team' | 'personal', after: string, reason: string, checked = true) => {
    const before = readText(path.join(root, ...rel.split('/'))) ?? '';
    files.push({ key: `project:${rel}`, rel, scope, exists: before !== '', before, after, hash: hashText(before), reason, checked: checked && before !== after });
  };

  const hasMemory = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'].some((f) => fs.existsSync(path.join(root, f)));
  if (!hasMemory) {
    const rel = personal ? 'CLAUDE.local.md' : 'CLAUDE.md';
    add(rel, personal ? 'personal' : 'team', memoryTemplate(p.name, units, commands), '구조·명령·규칙 자리를 담은 CLAUDE 초안');
  }
  const localRel = '.claude/settings.local.json';
  const localText = readText(path.join(root, localRel)) ?? '';
  const merged = mergeDeny(localText, DEFAULT_DENY);
  if (merged !== null && merged !== localText) add(localRel, 'personal', merged, '기본 차단 규칙(.env, 키 파일 읽기, git push)');

  return { units, commands, files, hooks: detectDefaults(root), mode: p.harnessMode };
}

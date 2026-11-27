import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from '../config.js';
import { getDb } from '../db/index.js';
import { readJsonFile, serializeJson } from './settings-file.js';
import { withoutMarker, localSettingsPath } from './hook-installer.js';
import { hashText } from './harness/files.js';

export type LibraryHookId = 'guard-dangerous' | 'guard-secrets' | 'auto-check' | 'test-gate';

export interface LibraryHook {
  id: LibraryHookId;
  name: string;
  event: 'PreToolUse' | 'PostToolUse' | 'Stop';
  matcher: string | null;
  description: string;
  needsCommand: boolean;
  timeout: number;
}

export const CATALOG: LibraryHook[] = [
  { id: 'guard-dangerous', name: '위험 명령 차단', event: 'PreToolUse', matcher: 'Bash', description: 'git push, rm -rf, DROP TABLE, git reset --hard를 막고 이유를 Claude에게 알려줍니다.', needsCommand: false, timeout: 10 },
  { id: 'guard-secrets', name: '비밀 파일 보호', event: 'PreToolUse', matcher: 'Read|Edit|Write|MultiEdit|Bash', description: '.env, *.pem, *.key, id_rsa 같은 비밀 파일 접근을 막습니다(.env.example은 허용).', needsCommand: false, timeout: 10 },
  { id: 'auto-check', name: '자동 검사', event: 'PostToolUse', matcher: 'Edit|Write|MultiEdit', description: '코드를 고친 뒤 빠른 검사(tsc, compileJava 등)를 돌리고, 실패하면 오류를 Claude에게 돌려줍니다.', needsCommand: true, timeout: 200 },
  { id: 'test-gate', name: '테스트 게이트', event: 'Stop', matcher: null, description: '변경이 있을 때 끝내기 전에 테스트를 돌리고, 실패하면 끝내지 못하게 해서 계속 고치게 합니다(연속 차단은 하지 않음).', needsCommand: true, timeout: 620 },
];

export const marker = (id: string) => `aioffice:${id}`;

/** Copy every library script into <dataDir>/hooks (refresh when the source changed). */
export function ensureLibraryScripts(): string {
  const src = path.resolve(import.meta.dirname, '..', '..', 'hook-library');
  const dest = path.join(getDataDir(), 'hooks');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(src)) {
    if (!f.endsWith('.mjs')) continue;
    const text = fs.readFileSync(path.join(src, f), 'utf-8');
    const target = path.join(dest, f);
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf-8') !== text) fs.writeFileSync(target, text, 'utf-8');
  }
  return dest.replace(/\\/g, '/');
}

export interface Defaults { autoCheck: { command: string; exts: string } | null; testGate: string | null }

/** Guess per-project commands from package.json / gradle. */
export function detectDefaults(root: string): Defaults {
  const pm = fs.existsSync(path.join(root, 'pnpm-lock.yaml')) ? 'pnpm' : fs.existsSync(path.join(root, 'yarn.lock')) ? 'yarn' : 'npm';
  const runScript = (s: string) => (pm === 'npm' ? `npm run ${s}` : `${pm} ${s}`);
  let scripts: Record<string, unknown> = {};
  try { scripts = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8')) as { scripts?: Record<string, unknown> }).scripts ?? {}; } catch { /* no package.json */ }
  const gradle = fs.existsSync(path.join(root, 'gradlew')) || fs.existsSync(path.join(root, 'gradlew.bat'));
  const gw = process.platform === 'win32' ? 'gradlew' : './gradlew';

  let autoCheck: Defaults['autoCheck'] = null;
  if (scripts['typecheck']) autoCheck = { command: runScript('typecheck'), exts: 'ts,tsx,vue' };
  else if (fs.existsSync(path.join(root, 'tsconfig.json'))) autoCheck = { command: 'npx tsc --noEmit', exts: 'ts,tsx' };
  else if (gradle) autoCheck = { command: `${gw} compileJava -q`, exts: 'java,kt' };

  let testGate: string | null = null;
  if (scripts['test']) testGate = pm === 'npm' ? 'npm test' : `${pm} test`;
  else if (gradle) testGate = `${gw} test -q`;
  return { autoCheck, testGate };
}

export function libraryCommand(id: LibraryHookId, opts: { command?: string; exts?: string } = {}): string {
  const dir = ensureLibraryScripts();
  const base = `node "${dir}/${id}.mjs" ${marker(id)}`;
  const enc = `b64:${Buffer.from(opts.command ?? '', 'utf-8').toString('base64')}`;
  if (id === 'auto-check') return `${base} ${(opts.exts ?? '').replace(/[^A-Za-z0-9,]/g, '') || '*'} -- ${enc}`;
  if (id === 'test-gate') return `${base} -- ${enc}`;
  return base;
}

type Group = { matcher?: string; hooks?: Array<Record<string, unknown>> };

/** Pure: settings with library hook `id` added (or removed when command is null). */
export function withLibraryHook(settings: Record<string, unknown>, hook: LibraryHook, command: string | null): Record<string, unknown> {
  const base = withoutMarker(settings, marker(hook.id));
  if (command === null) return base;
  const hooks: Record<string, unknown> = { ...((base['hooks'] as Record<string, unknown> | undefined) ?? {}) };
  const existing = Array.isArray(hooks[hook.event]) ? (hooks[hook.event] as Group[]) : [];
  const group: Group = { ...(hook.matcher ? { matcher: hook.matcher } : {}), hooks: [{ type: 'command', command, timeout: hook.timeout }] };
  hooks[hook.event] = [...existing, group];
  return { ...base, hooks };
}

function findCommand(settings: Record<string, unknown>, id: string): string | null {
  const hooks = settings['hooks'];
  if (!hooks || typeof hooks !== 'object') return null;
  for (const groups of Object.values(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups as Group[]) {
      for (const h of g.hooks ?? []) {
        const c = h['command'];
        if (typeof c === 'string' && c.includes(marker(id))) return c;
      }
    }
  }
  return null;
}

/** Parse "<exts> -- <cmd>" / "-- <cmd>" back out of an installed command. */
export function parseInstalled(id: LibraryHookId, command: string): { command: string; exts: string } {
  const after = command.split(marker(id))[1] ?? '';
  const i = after.indexOf(' -- ');
  let cmd = i >= 0 ? after.slice(i + 4).trim() : '';
  if (cmd.startsWith('b64:')) cmd = Buffer.from(cmd.slice(4), 'base64').toString('utf-8');
  const exts = id === 'auto-check' ? after.slice(0, i >= 0 ? i : undefined).trim() : '';
  return { command: cmd, exts: exts === '*' ? '' : exts };
}

export interface LibraryStatus extends LibraryHook {
  installed: boolean;
  command: string;
  exts: string;
  defaultCommand: string;
  defaultExts: string;
  lastFired: string | null;
  firedCount: number;
}

export function libraryStatus(projectId: string, root: string): LibraryStatus[] {
  let settings: Record<string, unknown> = {};
  try { settings = readJsonFile(localSettingsPath(root)).data; } catch { /* invalid JSON → treat as not installed */ }
  const defaults = detectDefaults(root);
  const db = getDb();
  return CATALOG.map((h) => {
    const installedCmd = findCommand(settings, h.id);
    const parsed = installedCmd ? parseInstalled(h.id, installedCmd) : { command: '', exts: '' };
    const stats = db.prepare(`SELECT COUNT(*) AS n, MAX(at) AS last FROM hook_event WHERE project_id = ? AND event = 'LibraryHook' AND detail = ?`).get(projectId, h.id)!;
    const defCmd = h.id === 'auto-check' ? defaults.autoCheck?.command ?? '' : h.id === 'test-gate' ? defaults.testGate ?? '' : '';
    return {
      ...h,
      installed: installedCmd !== null,
      command: parsed.command,
      exts: parsed.exts,
      defaultCommand: defCmd,
      defaultExts: h.id === 'auto-check' ? defaults.autoCheck?.exts ?? '' : '',
      lastFired: (stats['last'] as string | null) ?? null,
      firedCount: Number(stats['n'] ?? 0),
    };
  });
}

export function previewLibraryToggle(root: string, id: LibraryHookId, enable: boolean, opts: { command?: string; exts?: string }): { key: string; before: string; after: string; hash: string } {
  const hook = CATALOG.find((h) => h.id === id);
  if (!hook) throw new Error('Unknown hook');
  if (enable && hook.needsCommand && !opts.command?.trim()) throw new Error('실행할 명령을 입력하세요');
  if (opts.command && /[\r\n]/.test(opts.command)) throw new Error('명령은 한 줄이어야 합니다');
  const file = readJsonFile(localSettingsPath(root));
  const next = withLibraryHook(file.data, hook, enable ? libraryCommand(id, { command: opts.command?.trim(), exts: opts.exts }) : null);
  return { key: 'project:.claude/settings.local.json', before: file.text, after: serializeJson(next), hash: hashText(file.text) };
}

export function recordLibraryFire(projectId: string | null, terminalId: string, hookId: string, detail: string): void {
  getDb().prepare(`INSERT INTO hook_event (project_id, terminal_id, session_id, event, detail, payload_json) VALUES (?, ?, NULL, 'LibraryHook', ?, ?)`)
    .run(projectId, terminalId, hookId, JSON.stringify({ detail }));
}

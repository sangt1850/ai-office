import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getDataDir } from '../config.js';
import { readJsonFile, serializeJson, writeJsonFile } from './settings-file.js';

export const STATUS_MARKER = 'aioffice:status-report';

/** Events the status reporter listens to. PostToolUse marks "resumed after a permission prompt". */
export const STATUS_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd'] as const;

const MATCHER_EVENTS = new Set(['PreToolUse', 'PostToolUse']);

function librarySource(name: string): string {
  return path.resolve(import.meta.dirname, '..', '..', 'hook-library', name);
}

/** Copy the reporter script into the data dir and return its absolute path (forward slashes). */
export function ensureStatusScript(): string {
  const dir = path.join(getDataDir(), 'hooks');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, 'status-report.mjs');
  const src = librarySource('status-report.mjs');
  const srcText = fs.readFileSync(src, 'utf-8');
  if (!fs.existsSync(dest) || fs.readFileSync(dest, 'utf-8') !== srcText) {
    fs.writeFileSync(dest, srcText, 'utf-8');
  }
  return dest.replace(/\\/g, '/');
}

export function statusCommand(scriptPath: string): string {
  return `node "${scriptPath}" ${STATUS_MARKER}`;
}

export function localSettingsPath(projectRoot: string): string {
  return path.join(projectRoot, '.claude', 'settings.local.json');
}

type HookGroup = { matcher?: string; hooks?: Array<Record<string, unknown>> } & Record<string, unknown>;

function isOurs(group: HookGroup, marker: string): boolean {
  return Array.isArray(group.hooks) && group.hooks.some((h) => typeof h['command'] === 'string' && (h['command'] as string).includes(marker));
}

/** Pure: return settings with our marker entries removed. Other keys and hooks are untouched. */
export function withoutMarker(settings: Record<string, unknown>, marker: string): Record<string, unknown> {
  const next: Record<string, unknown> = { ...settings };
  const hooks = settings['hooks'];
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return next;
  const nextHooks: Record<string, unknown> = {};
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) { nextHooks[event] = groups; continue; }
    const kept = (groups as HookGroup[]).filter((g) => !isOurs(g, marker));
    if (kept.length > 0) nextHooks[event] = kept;
  }
  if (Object.keys(nextHooks).length > 0) next['hooks'] = nextHooks;
  else delete next['hooks'];
  return next;
}

/** Pure: return settings with the status reporter installed exactly once per event. */
export function withStatusHook(settings: Record<string, unknown>, command: string): Record<string, unknown> {
  const base = withoutMarker(settings, STATUS_MARKER);
  const hooks: Record<string, unknown> = { ...((base['hooks'] as Record<string, unknown> | undefined) ?? {}) };
  for (const event of STATUS_EVENTS) {
    const existing = Array.isArray(hooks[event]) ? (hooks[event] as HookGroup[]) : [];
    const group: HookGroup = {
      ...(MATCHER_EVENTS.has(event) ? { matcher: '*' } : {}),
      hooks: [{ type: 'command', command, timeout: 5 }],
    };
    hooks[event] = [...existing, group];
  }
  return { ...base, hooks };
}

export function hasStatusHook(settings: Record<string, unknown>): boolean {
  const hooks = settings['hooks'];
  if (!hooks || typeof hooks !== 'object') return false;
  return STATUS_EVENTS.every((e) => {
    const groups = (hooks as Record<string, unknown>)[e];
    return Array.isArray(groups) && (groups as HookGroup[]).some((g) => isOurs(g, STATUS_MARKER));
  });
}

export interface HookPreview {
  file: string;
  before: string;
  after: string;
}

export function previewStatusHook(projectRoot: string, install: boolean): HookPreview {
  const file = localSettingsPath(projectRoot);
  const cur = readJsonFile(file);
  const next = install ? withStatusHook(cur.data, statusCommand(ensureStatusScript())) : withoutMarker(cur.data, STATUS_MARKER);
  return { file, before: cur.text, after: serializeJson(next) };
}

export function installStatusHook(projectRoot: string): void {
  const file = localSettingsPath(projectRoot);
  const cur = readJsonFile(file);
  writeJsonFile(file, withStatusHook(cur.data, statusCommand(ensureStatusScript())));
  ensureLocalIgnored(projectRoot);
}

export function uninstallStatusHook(projectRoot: string): void {
  const file = localSettingsPath(projectRoot);
  const cur = readJsonFile(file);
  if (!cur.exists) return;
  writeJsonFile(file, withoutMarker(cur.data, STATUS_MARKER));
}

export function isStatusHookInstalled(projectRoot: string): boolean {
  try {
    return hasStatusHook(readJsonFile(localSettingsPath(projectRoot)).data);
  } catch {
    return false;
  }
}

/** Make sure personal files never get committed: add them to .git/info/exclude if git does not ignore them. */
export function ensureLocalIgnored(projectRoot: string, files: string[] = ['.claude/settings.local.json', 'CLAUDE.local.md']): string[] {
  const gitDir = path.join(projectRoot, '.git');
  if (!fs.existsSync(gitDir) || !fs.statSync(gitDir).isDirectory()) return [];
  const added: string[] = [];
  for (const f of files) {
    let ignored = false;
    try {
      execFileSync('git', ['check-ignore', '-q', f], { cwd: projectRoot, stdio: 'ignore', windowsHide: true });
      ignored = true;
    } catch {
      ignored = false;
    }
    if (ignored) continue;
    const exclude = path.join(gitDir, 'info', 'exclude');
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    const content = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf-8') : '';
    if (!content.split(/\r?\n/).includes(f)) {
      fs.appendFileSync(exclude, `${content.endsWith('\n') || content === '' ? '' : '\n'}${f}\n`, 'utf-8');
      added.push(f);
    }
  }
  return added;
}

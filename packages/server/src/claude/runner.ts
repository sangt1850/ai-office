import { createInterface } from 'node:readline';
import { spawnClaude } from '../platform/index.js';
import { loadConfig } from '../config.js';
import { parseStreamLine } from './parser.js';

export interface OneshotOptions {
  prompt: string;
  cwd: string;
  model?: string;
  maxTurns?: number;
  /** Extra env (e.g. account CLAUDE_CONFIG_DIR) */
  env?: Record<string, string>;
  /** Tools the model must not use. Defaults to AskUserQuestion only. */
  disallowedTools?: string[];
  /** Kill the process after this many ms (default 120s) */
  timeoutMs?: number;
  /** Built-in tools to make available at all (--tools). */
  tools?: string[];
  /** Tools that run without asking (--allowedTools). */
  allowedTools?: string[];
  /** Extra directories the model may access (--add-dir). */
  addDirs?: string[];
  /** Load no MCP servers (--strict-mcp-config without --mcp-config). */
  noMcp?: boolean;
  /** --setting-sources (e.g. "local" to ignore the user's and project's settings) */
  settingSources?: string;
  /** --permission-mode (e.g. "dontAsk": deny anything that would need approval) */
  permissionMode?: string;
}

/** Tools denied when Claude must only produce text (drafts). */
export const NO_TOOLS = ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'Read', 'Glob', 'Grep', 'TodoWrite', 'AskUserQuestion', 'Skill'];

/** Read-only file tools (no shell, no writes). */
export const READ_TOOLS = ['Read', 'Glob', 'Grep'];
/** Everything else stays denied in read-only mode. */
export const NO_WRITE_TOOLS = NO_TOOLS.filter((t) => !READ_TOOLS.includes(t));

/**
 * Permission rules that allow the read tools under one absolute folder only.
 * Claude Code writes absolute paths as //<path> (C:/x → //C:/x, /home/x → //home/x).
 * The folder must be a long, real path: Windows 8.3 short names (LEESAN~1) are treated
 * as suspicious and never match.
 */
export function readRulesFor(dir: string): string[] {
  const p = dir.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  return READ_TOOLS.map((t) => `${t}(//${p}/**)`);
}

/** Run a oneshot command (single prompt, waits for result). */
export async function runOneshot(options: OneshotOptions): Promise<{ text: string; costUsd?: number }> {
  const config = loadConfig();
  const model = options.model ?? config.claude.oneshotModel;
  const maxTurns = options.maxTurns ?? 1;

  const args = [
    '-p', options.prompt,
    '--output-format', 'stream-json',
    '--verbose',
    '--model', model,
    '--max-turns', String(maxTurns),
    '--disallowedTools', (options.disallowedTools ?? ['AskUserQuestion']).join(','),
  ];
  if (options.tools) args.push('--tools', options.tools.join(','));
  if (options.allowedTools?.length) args.push('--allowedTools', options.allowedTools.join(','));
  if (options.noMcp) args.push('--strict-mcp-config');
  if (options.settingSources !== undefined) args.push('--setting-sources', options.settingSources);
  if (options.permissionMode) args.push('--permission-mode', options.permissionMode);
  // --add-dir is variadic: keep it last so it does not swallow other flags
  if (options.addDirs?.length) args.push('--add-dir', ...options.addDirs);

  return new Promise((resolve, reject) => {
    const { process: child } = spawnClaude(args, {
      cwd: options.cwd,
      configBin: config.claude.bin,
      env: options.env,
    });
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, options.timeoutMs ?? 120_000);

    let resultText = '';
    let costUsd: number | undefined;

    const rl = createInterface({ input: child.stdout! });
    rl.on('line', (line) => {
      const event = parseStreamLine(line);
      if (event?.t === 'result') {
        resultText = event.text;
        costUsd = event.costUsd;
      }
    });

    child.on('exit', () => {
      clearTimeout(timer);
      resolve({ text: resultText, costUsd });
    });

    child.on('error', (err) => {
      reject(err);
    });
  });
}

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnClaudePty, killProcessTree, type IPty } from '../platform/index.js';
import { eventBus } from '../event-bus.js';
import { loadConfig } from '../config.js';
import { isSessionId } from '../claude/transcript.js';
import { getProject } from './project-service.js';
import { getProjectAccountEnv, getAccount, getAccountEnv, getDefaultAccount } from './account-service.js';
import { resolveConfigDir, ensureTranscriptAvailable } from './session-service.js';
import { installStatusHook } from './hook-installer.js';
import { statusService } from './status-service.js';
import { TerminalScreen, type ScreenSnapshot } from './terminal-screen.js';

const EXIT_GRACE_MS = 3000;

interface PtyEntry {
  pty: IPty;
  ptyId: string;
  projectId: string;
  label: string;
  index: number;
  dead: boolean;
  /** destroy() was called: hidden from lists and status even before the process exits. */
  closing: boolean;
  /** Current screen, for restoring a view that attaches later. */
  screen: TerminalScreen;
  accountId: string | null;
  /** Resolves once the pty process has exited. */
  exited: Promise<void>;
}

export interface CreateTerminalOptions {
  cols: number;
  rows: number;
  accountId?: string;
  /** Tab label override (account switch keeps the user's tab name). */
  label?: string;
  resumeSessionId?: string;
  /** First message for a new session (one line; the user still sees and drives the terminal). */
  initialPrompt?: string;
}

export interface TerminalSummary {
  ptyId: string;
  index: number;
  label: string;
}

export function terminalArgs(opts: { model: string; extraArgs: string[]; resumeSessionId?: string; initialPrompt?: string }): string[] {
  const args: string[] = [];
  if (opts.model) args.push('--model', opts.model);
  if (opts.resumeSessionId) {
    if (!isSessionId(opts.resumeSessionId)) throw new Error('Invalid session id');
    args.push('--resume', opts.resumeSessionId);
  }
  args.push(...opts.extraArgs);
  if (opts.initialPrompt && !opts.resumeSessionId) args.push(opts.initialPrompt.replace(/[\r\n]+/g, ' ').slice(0, 500));
  return args;
}

class TerminalService {
  private entries = new Map<string, PtyEntry>();
  private projectCounters = new Map<string, number>();

  create(projectId: string, opts: CreateTerminalOptions): TerminalSummary {
    const project = getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    if (!fs.existsSync(project.rootPath)) throw new Error(`Project folder does not exist: ${project.rootPath}`);

    const config = loadConfig();
    const ptyId = randomUUID();
    const counter = (this.projectCounters.get(projectId) ?? 0) + 1;
    this.projectCounters.set(projectId, counter);
    const label = opts.label ?? (opts.resumeSessionId ? `재개 ${counter}` : `Terminal ${counter}`);

    if (project.statusHook) {
      try {
        installStatusHook(project.rootPath);
      } catch (err) {
        console.error('[terminal] status hook install failed:', err);
      }
    }

    let accountEnv: Record<string, string>;
    let accountId: string | null = null;
    const account = opts.accountId ? getAccount(opts.accountId) : undefined;
    if (account) {
      accountEnv = getAccountEnv(account);
      accountId = account.id;
    } else {
      accountEnv = getProjectAccountEnv(projectId);
      accountId = project.accountId;
    }

    const env: Record<string, string> = {
      ...accountEnv,
      AIOFFICE_URL: `http://127.0.0.1:${config.server.port}`,
      AIOFFICE_PROJECT_ID: projectId,
      AIOFFICE_TERMINAL_ID: ptyId,
    };

    const args = terminalArgs({
      model: config.claude.terminalModel,
      extraArgs: config.claude.extraArgs,
      resumeSessionId: opts.resumeSessionId,
      initialPrompt: opts.initialPrompt,
    });

    const ptyProcess = spawnClaudePty(args, {
      cwd: project.rootPath,
      cols: opts.cols,
      rows: opts.rows,
      env,
      configBin: config.claude.bin,
    });

    let markExited: () => void = () => {};
    const exited = new Promise<void>((resolve) => { markExited = resolve; });
    const entry: PtyEntry = {
      pty: ptyProcess,
      ptyId,
      projectId,
      label,
      index: counter,
      dead: false,
      closing: false,
      screen: new TerminalScreen(opts.cols, opts.rows),
      accountId,
      exited,
    };
    this.entries.set(ptyId, entry);
    statusService.register({ ptyId, projectId, label, index: counter });
    // node-pty 1.2 spawns asynchronously on Windows: pty.pid is 0 until the process starts, so read it when needed
    console.log(`[terminal] created ptyId=${ptyId.slice(0, 8)} project=${project.name}`);

    ptyProcess.onData((data: string) => {
      // Same tick as the emit: a snapshot taken later includes this chunk, one taken earlier does not
      entry.screen.write(data);
      eventBus.emit('ws:pty:output', { ptyId, data });
    });

    ptyProcess.onExit(({ exitCode }) => {
      console.log(`[terminal] exit ptyId=${ptyId.slice(0, 8)} code=${exitCode}`);
      entry.dead = true;
      this.cleanup(ptyId);
      eventBus.emit('ws:broadcast', { type: 'pty.exited', ptyId, projectId });
      markExited();
    });

    return { ptyId, index: counter, label };
  }

  /**
   * Move a running session to another account: close this terminal, then resume the same
   * session id in a new terminal that runs under the target account's config dir.
   */
  async switchAccount(ptyId: string, accountId: string, size: { cols: number; rows: number }): Promise<TerminalSummary> {
    const entry = this.entries.get(ptyId);
    if (!entry || entry.dead) throw new Error('Terminal not found');
    const target = getAccount(accountId);
    if (!target) throw new Error('Account not found');
    const status = statusService.get(ptyId);
    const sessionId = status?.sessionId ?? null;
    if (!sessionId) throw new Error('이 터미널은 아직 세션이 시작되지 않아 이어갈 수 없습니다. 첫 메시지를 보낸 뒤 다시 시도하세요.');
    const project = getProject(entry.projectId);
    if (!project) throw new Error('Project not found');

    const currentAccountId = entry.accountId ?? project.accountId ?? getDefaultAccount()?.id ?? null;
    if (currentAccountId === target.id) throw new Error('이미 이 계정으로 실행 중입니다.');

    const fromDir = resolveConfigDir(entry.accountId ? getAccount(entry.accountId) : undefined, entry.projectId);
    const toDir = resolveConfigDir(target, entry.projectId);
    ensureTranscriptAvailable(sessionId, project.rootPath, fromDir, toDir);

    const label = entry.label;
    this.destroy(ptyId);
    await Promise.race([entry.exited, new Promise<void>((r) => setTimeout(r, EXIT_GRACE_MS + 3000))]);
    if (!entry.dead) throw new Error('기존 터미널이 종료되지 않았습니다. 터미널을 직접 닫은 뒤 이전 세션 재개를 이용하세요.');
    return this.create(entry.projectId, { ...size, accountId: target.id, resumeSessionId: sessionId, label });
  }

  list(projectId: string): TerminalSummary[] {
    const result: TerminalSummary[] = [];
    for (const entry of this.entries.values()) {
      if (entry.projectId === projectId && !entry.dead && !entry.closing) {
        result.push({ ptyId: entry.ptyId, index: entry.index, label: entry.label });
      }
    }
    return result.sort((a, b) => a.index - b.index);
  }

  /** Live terminals with their process id (0 while a Windows pty is still starting). */
  liveProcesses(): { ptyId: string; projectId: string; label: string; pid: number }[] {
    const out: { ptyId: string; projectId: string; label: string; pid: number }[] = [];
    for (const e of this.entries.values()) {
      if (e.dead) continue;
      let pid = 0;
      try { pid = e.pty.pid; } catch { pid = 0; }
      out.push({ ptyId: e.ptyId, projectId: e.projectId, label: e.label, pid });
    }
    return out;
  }

  has(ptyId: string): boolean {
    const e = this.entries.get(ptyId);
    return !!e && !e.dead;
  }

  /**
   * The current screen for re-attaching a view (null when the terminal is gone). It covers all output
   * emitted before this call; subscribe the view first so later output is not missed.
   */
  async snapshot(ptyId: string): Promise<ScreenSnapshot | null> {
    const e = this.entries.get(ptyId);
    if (!e || e.dead) return null;
    return e.screen.snapshot();
  }

  rename(ptyId: string, label: string): boolean {
    const entry = this.entries.get(ptyId);
    if (!entry || entry.dead) return false;
    entry.label = label;
    statusService.rename(ptyId, label);
    return true;
  }

  write(ptyId: string, data: string): void {
    const entry = this.entries.get(ptyId);
    if (!entry || entry.dead) return;
    entry.pty.write(data);
  }

  resize(ptyId: string, cols: number, rows: number): void {
    const entry = this.entries.get(ptyId);
    if (!entry || entry.dead) return;
    if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols < 2 || rows < 2) return;
    try {
      entry.pty.resize(Math.floor(cols), Math.floor(rows));
      entry.screen.resize(Math.floor(cols), Math.floor(rows));
    } catch { /* pty may be closing */ }
  }

  /** Ask claude to exit (Ctrl-C twice), then kill the process tree if it is still alive. */
  destroy(ptyId: string): boolean {
    const entry = this.entries.get(ptyId);
    if (!entry) return false;
    if (entry.dead) { this.cleanup(ptyId); return true; }
    // Drop the status now: Claude's exit hooks would otherwise re-broadcast the tab while it shuts down
    entry.closing = true;
    statusService.remove(ptyId);
    try {
      entry.pty.write('\x03');
      setTimeout(() => { if (!entry.dead) { try { entry.pty.write('\x03'); } catch { /* closing */ } } }, 150);
    } catch { /* ignore */ }
    setTimeout(() => {
      if (!entry.dead) {
        // pty.kill() first: after taskkill the console is gone and node-pty's helper logs "AttachConsole failed"
        const pid = entry.pty.pid;
        try { entry.pty.kill(); } catch { /* already gone */ }
        void killProcessTree(pid);
      }
    }, EXIT_GRACE_MS);
    return true;
  }

  destroyProject(projectId: string): void {
    for (const e of [...this.entries.values()]) {
      if (e.projectId === projectId) this.destroy(e.ptyId);
    }
  }

  destroyAll(): void {
    for (const e of [...this.entries.values()]) {
      if (!e.dead) {
        const pid = e.pty.pid;
        try { e.pty.kill(); } catch { /* ignore */ }
        void killProcessTree(pid);
      }
    }
  }

  private cleanup(ptyId: string): void {
    const entry = this.entries.get(ptyId);
    if (!entry) return;
    this.entries.delete(ptyId);
    entry.screen.dispose();
    statusService.remove(ptyId);

    // Remove pasted screenshots once the project has no open terminals
    if (this.list(entry.projectId).length === 0) {
      const project = getProject(entry.projectId);
      if (project) {
        const uploadDir = path.join(project.rootPath, '.aioffice', 'uploads');
        try {
          for (const f of fs.readdirSync(uploadDir)) {
            try { fs.unlinkSync(path.join(uploadDir, f)); } catch { /* ignore */ }
          }
        } catch { /* no uploads */ }
      }
    }
  }
}

export const terminalService = new TerminalService();

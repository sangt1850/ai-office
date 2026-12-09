/**
 * Server-side copy of each terminal's screen (headless xterm.js), so a view that attaches later
 * (project switch, page reload, reconnect, another device) gets the exact current screen instead of
 * a replay of raw output.
 *
 * Replaying raw output was the main cause of broken screens: the replay buffer was cut at an
 * arbitrary byte (mid escape sequence / mid character), it had been rendered for older sizes, and
 * modes set at startup (bracketed paste, cursor visibility) fell off its start.
 */
import { createRequire } from 'node:module';
import type { Terminal as HeadlessTerminal } from '@xterm/headless';
import type { SerializeAddon as SerializeAddonT } from '@xterm/addon-serialize';

const require = createRequire(import.meta.url);
const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize') as typeof import('@xterm/addon-serialize');
const { Unicode11Addon } = require('@xterm/addon-unicode11') as typeof import('@xterm/addon-unicode11');

/** Lines kept above the screen for a re-attached view. */
const SCROLLBACK = 3000;
/** A snapshot never waits longer than this for queued output to be parsed. */
const SNAPSHOT_TIMEOUT_MS = 2000;

export interface ScreenSnapshot {
  data: string;
  cols: number;
  rows: number;
}

export class TerminalScreen {
  private readonly term: HeadlessTerminal;
  private readonly serializer: SerializeAddonT;
  private disposed = false;
  private readonly waiting = new Set<() => void>();

  constructor(cols: number, rows: number) {
    this.term = new Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
    this.serializer = new SerializeAddon();
    this.term.loadAddon(this.serializer);
    // Same character widths as the browser view and as Claude Code's own layout (Korean, emoji)
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = '11';
  }

  write(data: string): void {
    if (!this.disposed) this.term.write(data);
  }

  /** Resize in stream order: output written before the resize is parsed at the old size. */
  resize(cols: number, rows: number): void {
    if (this.disposed) return;
    this.term.write('', () => {
      if (!this.disposed && (cols !== this.term.cols || rows !== this.term.rows)) this.term.resize(cols, rows);
    });
  }

  /**
   * The screen (with scrollback, cursor and terminal modes) as of every write made before this call,
   * and nothing written after it: output that arrives later is sent to the view separately.
   */
  snapshot(): Promise<ScreenSnapshot> {
    if (this.disposed) return Promise.resolve({ data: '', ...this.size });
    return new Promise((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.waiting.delete(finish);
        // Size of the moment: the view writes the snapshot at this size, then fits (xterm reflows)
        resolve({ data: this.disposed ? '' : this.serializer.serialize({ scrollback: SCROLLBACK }), ...this.size });
      };
      const timer = setTimeout(finish, SNAPSHOT_TIMEOUT_MS);
      this.waiting.add(finish);
      // The callback runs right after everything queued before it is parsed
      this.term.write('', finish);
    });
  }

  get size(): { cols: number; rows: number } {
    return { cols: this.term.cols, rows: this.term.rows };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const finish of [...this.waiting]) finish();
    this.term.dispose();
  }
}

import { create } from 'zustand';

export interface TerminalSettings {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: 'bar' | 'block' | 'underline';
  cursorBlink: boolean;
  scrollback: number;
}

const DEFAULTS: TerminalSettings = {
  fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'SF Mono', monospace",
  fontSize: 13,
  lineHeight: 1.5,
  cursorStyle: 'bar',
  cursorBlink: true,
  scrollback: 10000,
};

const STORAGE_KEY = 'ai-office:settings:terminal';
const NOTIFY_KEY = 'ai-office:settings:notify';

export interface NotifySettings {
  /** Browser notification when a terminal waits for permission or input */
  waiting: boolean;
  /** Browser notification when a turn finishes */
  done: boolean;
  /** Also notify for the terminal you are looking at */
  whenVisible: boolean;
  /** PC overload, server down, new errors (ops screens) */
  ops: boolean;
}

const NOTIFY_DEFAULTS: NotifySettings = { waiting: true, done: true, whenVisible: false, ops: true };

function loadNotify(): NotifySettings {
  try {
    const raw = localStorage.getItem(NOTIFY_KEY);
    if (raw) return { ...NOTIFY_DEFAULTS, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { ...NOTIFY_DEFAULTS };
}

function load(): TerminalSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { ...DEFAULTS };
}

function save(s: TerminalSettings): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

interface SettingsState {
  terminal: TerminalSettings;
  notify: NotifySettings;
  updateTerminal(patch: Partial<TerminalSettings>): void;
  resetTerminal(): void;
  updateNotify(patch: Partial<NotifySettings>): void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  terminal: load(),
  notify: loadNotify(),
  updateNotify: (patch) =>
    set((s) => {
      const next = { ...s.notify, ...patch };
      try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return { notify: next };
    }),
  updateTerminal: (patch) =>
    set((s) => {
      const next = { ...s.terminal, ...patch };
      save(next);
      return { terminal: next };
    }),
  resetTerminal: () =>
    set(() => {
      save(DEFAULTS);
      return { terminal: { ...DEFAULTS } };
    }),
}));

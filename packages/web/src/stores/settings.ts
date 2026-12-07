import { create } from 'zustand';
import {
  isAccent, isTerminalThemeId, isThemeMode, resolveTerminalTheme, themeVariables,
  type AccentId, type ResolvedTheme, type TerminalThemeId, type ThemeMode,
} from '../lib/themes';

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

export interface AppearanceSettings {
  mode: ThemeMode;
  accent: AccentId;
  /** 'auto' follows the app theme */
  terminalTheme: TerminalThemeId;
}

const APPEARANCE_DEFAULTS: AppearanceSettings = { mode: 'dark', accent: 'violet', terminalTheme: 'auto' };
const APPEARANCE_KEY = 'ai-office:settings:appearance';

function loadAppearance(): AppearanceSettings {
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Record<string, unknown>;
      return {
        mode: isThemeMode(p['mode']) ? p['mode'] : APPEARANCE_DEFAULTS.mode,
        accent: isAccent(p['accent']) ? p['accent'] : APPEARANCE_DEFAULTS.accent,
        terminalTheme: isTerminalThemeId(p['terminalTheme']) ? p['terminalTheme'] : APPEARANCE_DEFAULTS.terminalTheme,
      };
    }
  } catch { /* ignore */ }
  return { ...APPEARANCE_DEFAULTS };
}

function systemPrefersLight(): boolean {
  try { return window.matchMedia('(prefers-color-scheme: light)').matches; } catch { return false; }
}

export function resolveMode(mode: ThemeMode): ResolvedTheme {
  return mode === 'system' ? (systemPrefersLight() ? 'light' : 'dark') : mode;
}

/** Push the theme to <html>: data attribute, color-scheme and CSS variables. */
function applyAppearance(a: AppearanceSettings, resolved: ResolvedTheme): void {
  const root = document.documentElement;
  root.dataset['theme'] = resolved;
  root.style.colorScheme = resolved;
  for (const [k, v] of Object.entries(themeVariables(resolved, a.accent))) root.style.setProperty(k, v);
  const term = resolveTerminalTheme(a.terminalTheme, resolved);
  root.style.setProperty('--term-bg', term.background);
  root.style.setProperty('--term-fg', term.foreground);
}

interface SettingsState {
  terminal: TerminalSettings;
  notify: NotifySettings;
  appearance: AppearanceSettings;
  /** Resolved app theme (mode 'system' follows the OS) */
  resolvedTheme: ResolvedTheme;
  updateAppearance(patch: Partial<AppearanceSettings>): void;
  updateTerminal(patch: Partial<TerminalSettings>): void;
  resetTerminal(): void;
  updateNotify(patch: Partial<NotifySettings>): void;
}

const initialAppearance = loadAppearance();
const initialResolved = resolveMode(initialAppearance.mode);
// Apply before first render so there is no flash of the wrong theme
if (typeof document !== 'undefined') applyAppearance(initialAppearance, initialResolved);

export const useSettingsStore = create<SettingsState>((set, get) => ({
  terminal: load(),
  notify: loadNotify(),
  appearance: initialAppearance,
  resolvedTheme: initialResolved,
  updateAppearance: (patch) => {
    const next = { ...get().appearance, ...patch };
    try { localStorage.setItem(APPEARANCE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    const resolved = resolveMode(next.mode);
    applyAppearance(next, resolved);
    set({ appearance: next, resolvedTheme: resolved });
  },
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

// Follow the OS theme while mode is 'system'
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    const { appearance } = useSettingsStore.getState();
    if (appearance.mode !== 'system') return;
    const resolved = resolveMode('system');
    applyAppearance(appearance, resolved);
    useSettingsStore.setState({ resolvedTheme: resolved });
  });
}

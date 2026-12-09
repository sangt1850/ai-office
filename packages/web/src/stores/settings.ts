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

export type OfficeTheme = 'office' | 'dog' | 'cat';
export type OfficeTime = 'auto' | 'day' | 'night';
/** 'system' follows prefers-reduced-motion (Windows "animation effects" off → still) */
export type OfficeMotion = 'on' | 'system' | 'off';

export interface OfficeSettings {
  theme: OfficeTheme;
  time: OfficeTime;
  /** 'all', or the ids of the projects whose terminals get a character */
  projects: 'all' | string[];
  /** Name tag over a character: project only, or project · terminal */
  label: 'project' | 'project-terminal';
  motion: OfficeMotion;
}

const OFFICE_DEFAULTS: OfficeSettings = { theme: 'office', time: 'auto', projects: 'all', label: 'project-terminal', motion: 'on' };
const OFFICE_KEY = 'ai-office:settings:office';

function loadOffice(): OfficeSettings {
  try {
    const raw = localStorage.getItem(OFFICE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Record<string, unknown>;
      const theme = p['theme'], time = p['time'], projects = p['projects'], label = p['label'], motion = p['motion'];
      return {
        theme: theme === 'office' || theme === 'dog' || theme === 'cat' ? theme : OFFICE_DEFAULTS.theme,
        time: time === 'auto' || time === 'day' || time === 'night' ? time : OFFICE_DEFAULTS.time,
        projects: Array.isArray(projects) ? projects.filter((x): x is string => typeof x === 'string') : 'all',
        label: label === 'project' || label === 'project-terminal' ? label : OFFICE_DEFAULTS.label,
        motion: motion === 'on' || motion === 'system' || motion === 'off' ? motion : OFFICE_DEFAULTS.motion,
      };
    }
  } catch { /* ignore */ }
  return { ...OFFICE_DEFAULTS };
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
  const vars = themeVariables(resolved, a.accent);
  // Light mode overrides every palette shade; dark mode sets only a few. Drop palette
  // overrides the new theme doesn't set, or light colors linger after switching back to dark.
  for (const k of Array.from(root.style)) {
    if (k.startsWith('--color-') && !(k in vars)) root.style.removeProperty(k);
  }
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  const term = resolveTerminalTheme(a.terminalTheme, resolved);
  root.style.setProperty('--term-bg', term.background);
  root.style.setProperty('--term-fg', term.foreground);
}

interface SettingsState {
  terminal: TerminalSettings;
  notify: NotifySettings;
  appearance: AppearanceSettings;
  office: OfficeSettings;
  updateOffice(patch: Partial<OfficeSettings>): void;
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
  office: loadOffice(),
  updateOffice: (patch) =>
    set((s) => {
      const next = { ...s.office, ...patch };
      try { localStorage.setItem(OFFICE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return { office: next };
    }),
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

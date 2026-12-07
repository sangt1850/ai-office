/**
 * App + terminal themes.
 *
 * The UI uses Tailwind palette classes (zinc, violet, red, ...), which compile to CSS variables.
 * Switching theme therefore only means overriding those variables on <html>:
 *  - light: every palette is mirrored (shade s -> 1000 - s), so `text-zinc-100` becomes dark text, `bg-zinc-900` a light panel.
 *  - accent: the `violet` scale is replaced by another hue.
 * Terminal colors are independent xterm ITheme presets.
 */

export type ThemeMode = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';
export type AccentId = 'violet' | 'blue' | 'emerald' | 'rose';

type Scale = Record<number, string>;

const ZINC: Scale = {
  50: 'oklch(98.5% 0 0)', 100: 'oklch(96.7% 0.001 286.375)', 200: 'oklch(92% 0.004 286.32)',
  300: 'oklch(87.1% 0.006 286.286)', 400: 'oklch(70.5% 0.015 286.067)', 500: 'oklch(55.2% 0.016 285.938)',
  600: 'oklch(44.2% 0.017 285.786)', 700: 'oklch(37% 0.013 285.805)', 800: 'oklch(27.4% 0.006 286.033)',
  900: 'oklch(21% 0.006 285.885)', 950: 'oklch(14.1% 0.005 285.823)',
};

const VIOLET: Scale = {
  50: 'oklch(96.9% 0.016 293.756)', 100: 'oklch(94.3% 0.029 294.588)', 200: 'oklch(89.4% 0.057 293.283)',
  300: 'oklch(81.1% 0.111 293.571)', 400: 'oklch(70.2% 0.183 293.541)', 500: 'oklch(60.6% 0.25 292.717)',
  600: 'oklch(54.1% 0.281 293.009)', 700: 'oklch(49.1% 0.27 292.581)', 800: 'oklch(43.2% 0.232 292.759)',
  900: 'oklch(38% 0.189 293.745)', 950: 'oklch(28.3% 0.141 291.089)',
};
const BLUE: Scale = {
  50: 'oklch(97% 0.014 254.604)', 100: 'oklch(93.2% 0.032 255.585)', 200: 'oklch(88.2% 0.059 254.128)',
  300: 'oklch(80.9% 0.105 251.813)', 400: 'oklch(70.7% 0.165 254.624)', 500: 'oklch(62.3% 0.214 259.815)',
  600: 'oklch(54.6% 0.245 262.881)', 700: 'oklch(48.8% 0.243 264.376)', 800: 'oklch(42.4% 0.199 265.638)',
  900: 'oklch(37.9% 0.146 265.522)', 950: 'oklch(28.2% 0.091 267.935)',
};
const EMERALD: Scale = {
  50: 'oklch(97.9% 0.021 166.113)', 100: 'oklch(95% 0.052 163.051)', 200: 'oklch(90.5% 0.093 164.15)',
  300: 'oklch(84.5% 0.143 164.978)', 400: 'oklch(76.5% 0.177 163.223)', 500: 'oklch(69.6% 0.17 162.48)',
  600: 'oklch(59.6% 0.145 163.225)', 700: 'oklch(50.8% 0.118 165.612)', 800: 'oklch(43.2% 0.095 166.913)',
  900: 'oklch(37.8% 0.077 168.94)', 950: 'oklch(26.2% 0.051 172.552)',
};
const ROSE: Scale = {
  50: 'oklch(96.9% 0.015 12.422)', 100: 'oklch(94.1% 0.03 12.58)', 200: 'oklch(89.2% 0.058 10.001)',
  300: 'oklch(81% 0.117 11.638)', 400: 'oklch(71.2% 0.194 13.428)', 500: 'oklch(64.5% 0.246 16.439)',
  600: 'oklch(58.6% 0.253 17.585)', 700: 'oklch(51.4% 0.222 16.935)', 800: 'oklch(45.5% 0.188 13.697)',
  900: 'oklch(41% 0.159 10.272)', 950: 'oklch(27.1% 0.105 12.094)',
};

// Status hues used by the UI. Only shades the UI uses (and their mirror shades) are needed.
const RED: Scale = {
  50: 'oklch(97.1% 0.013 17.38)', 100: 'oklch(93.6% 0.032 17.717)', 200: 'oklch(88.5% 0.062 18.334)',
  300: 'oklch(80.8% 0.114 19.571)', 400: 'oklch(70.4% 0.191 22.216)', 500: 'oklch(63.7% 0.237 25.331)',
  600: 'oklch(57.7% 0.245 27.325)', 700: 'oklch(50.5% 0.213 27.518)', 800: 'oklch(44.4% 0.177 26.899)',
  900: 'oklch(39.6% 0.141 25.723)', 950: 'oklch(25.8% 0.092 26.042)',
};
const AMBER: Scale = {
  50: 'oklch(98.7% 0.022 95.277)', 100: 'oklch(96.2% 0.059 95.617)', 200: 'oklch(92.4% 0.12 95.746)',
  300: 'oklch(87.9% 0.169 91.605)', 400: 'oklch(82.8% 0.189 84.429)', 500: 'oklch(76.9% 0.188 70.08)',
  600: 'oklch(66.6% 0.179 58.318)', 700: 'oklch(55.5% 0.163 48.998)', 800: 'oklch(47.3% 0.137 46.201)',
  900: 'oklch(41.4% 0.112 45.904)', 950: 'oklch(27.9% 0.077 45.635)',
};
const GREEN: Scale = {
  100: 'oklch(96.2% 0.044 156.743)', 200: 'oklch(92.5% 0.084 155.995)', 300: 'oklch(87.1% 0.15 154.449)',
  400: 'oklch(79.2% 0.209 151.711)', 500: 'oklch(72.3% 0.219 149.579)', 600: 'oklch(62.7% 0.194 149.214)',
  700: 'oklch(52.7% 0.154 150.069)', 800: 'oklch(44.8% 0.119 151.328)', 900: 'oklch(39.3% 0.095 152.535)',
};
const ORANGE: Scale = {
  50: 'oklch(98% 0.016 73.684)', 200: 'oklch(90.1% 0.076 70.697)', 400: 'oklch(75% 0.183 55.934)',
  600: 'oklch(64.6% 0.222 41.116)', 800: 'oklch(47% 0.157 37.304)', 950: 'oklch(26.6% 0.079 36.259)',
};
const SKY: Scale = {
  50: 'oklch(97.7% 0.013 236.62)', 100: 'oklch(95.1% 0.026 236.824)', 200: 'oklch(90.1% 0.058 230.902)',
  300: 'oklch(82.8% 0.111 230.318)', 400: 'oklch(74.6% 0.16 232.661)', 600: 'oklch(58.8% 0.158 241.966)',
  700: 'oklch(50% 0.134 242.749)', 800: 'oklch(44.3% 0.11 240.79)', 900: 'oklch(39.1% 0.09 240.876)',
  950: 'oklch(29.3% 0.066 243.157)',
};
const TEAL: Scale = {
  50: 'oklch(98.4% 0.014 180.72)', 100: 'oklch(95.3% 0.051 180.801)', 200: 'oklch(91% 0.096 180.426)',
  800: 'oklch(43.7% 0.078 188.216)', 900: 'oklch(38.6% 0.063 188.416)', 950: 'oklch(27.7% 0.046 192.524)',
};

const STATUS_HUES: Record<string, Scale> = {
  zinc: ZINC, red: RED, amber: AMBER, emerald: EMERALD, blue: BLUE, green: GREEN, orange: ORANGE, sky: SKY, teal: TEAL,
};

export const ACCENTS: { id: AccentId; label: string; scale: Scale }[] = [
  { id: 'violet', label: '보라', scale: VIOLET },
  { id: 'blue', label: '파랑', scale: BLUE },
  { id: 'emerald', label: '초록', scale: EMERALD },
  { id: 'rose', label: '분홍', scale: ROSE },
];

const mirror = (shade: number): number => 1000 - shade;

/** CSS variables to set on <html> for a given app theme + accent. Dark with violet = no overrides needed, but set anyway for symmetry. */
export function themeVariables(theme: ResolvedTheme, accent: AccentId): Record<string, string> {
  const vars: Record<string, string> = {};
  const light = theme === 'light';

  if (light) {
    for (const [hue, table] of Object.entries(STATUS_HUES)) {
      for (const key of Object.keys(table)) {
        const shade = Number(key);
        const src = table[mirror(shade)];
        if (shade === 500) continue; // 500 is the same in both themes
        if (src) vars[`--color-${hue}-${shade}`] = src;
      }
    }
    vars['--color-canvas'] = 'oklch(0.94 0.003 286)';
    vars['--color-canvas-dark'] = 'oklch(0.9 0.004 286)';
    vars['--color-sunken'] = '#ffffff';
    vars['--color-raised'] = '#fafafa';
    vars['--app-fg'] = 'oklch(0.25 0.01 286)';
    vars['--scroll-thumb'] = 'oklch(0.75 0.005 286)';
    vars['--scroll-thumb-hover'] = 'oklch(0.65 0.005 286)';
  } else {
    vars['--color-canvas'] = 'oklch(0.145 0 0)';
    vars['--color-canvas-dark'] = 'oklch(0.1 0 0)';
    vars['--color-sunken'] = '#0c0c0e';
    vars['--color-raised'] = '#141416';
    vars['--app-fg'] = 'oklch(0.92 0 0)';
    vars['--scroll-thumb'] = 'oklch(0.35 0 0)';
    vars['--scroll-thumb-hover'] = 'oklch(0.45 0 0)';
  }

  // Accent replaces the `violet` scale (mirrored in light like every other hue)
  const accentScale = (ACCENTS.find((a) => a.id === accent) ?? ACCENTS[0]!).scale;
  for (const key of Object.keys(accentScale)) {
    const shade = Number(key);
    const value = light && shade !== 500 ? accentScale[mirror(shade)] : accentScale[shade];
    if (value) vars[`--color-violet-${shade}`] = value;
  }
  return vars;
}

// ---------------------------------------------------------------------------
// Terminal (xterm) presets
// ---------------------------------------------------------------------------

export interface TerminalTheme {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  selectionForeground?: string;
  black: string; red: string; green: string; yellow: string;
  blue: string; magenta: string; cyan: string; white: string;
  brightBlack: string; brightRed: string; brightGreen: string; brightYellow: string;
  brightBlue: string; brightMagenta: string; brightCyan: string; brightWhite: string;
}

export type TerminalThemeId =
  | 'auto' | 'default-dark' | 'default-light' | 'dracula' | 'tokyo-night' | 'one-dark' | 'solarized-dark' | 'solarized-light' | 'monokai';

export const TERMINAL_PRESETS: Record<Exclude<TerminalThemeId, 'auto'>, { label: string; light: boolean; theme: TerminalTheme }> = {
  'default-dark': {
    label: '기본 다크', light: false,
    theme: {
      background: '#0c0c0e', foreground: '#d4d4d8', cursor: '#a78bfa', cursorAccent: '#0c0c0e',
      selectionBackground: '#7c3aed50', selectionForeground: '#f4f4f5',
      black: '#27272a', red: '#f87171', green: '#4ade80', yellow: '#fbbf24', blue: '#60a5fa', magenta: '#c084fc', cyan: '#22d3ee', white: '#d4d4d8',
      brightBlack: '#52525b', brightRed: '#fca5a5', brightGreen: '#86efac', brightYellow: '#fde68a', brightBlue: '#93c5fd', brightMagenta: '#d8b4fe', brightCyan: '#67e8f9', brightWhite: '#fafafa',
    },
  },
  'default-light': {
    label: '기본 라이트', light: true,
    theme: {
      background: '#ffffff', foreground: '#27272a', cursor: '#7c3aed', cursorAccent: '#ffffff',
      selectionBackground: '#7c3aed30', selectionForeground: '#18181b',
      black: '#3f3f46', red: '#dc2626', green: '#16a34a', yellow: '#b45309', blue: '#2563eb', magenta: '#9333ea', cyan: '#0e7490', white: '#a1a1aa',
      brightBlack: '#71717a', brightRed: '#ef4444', brightGreen: '#22c55e', brightYellow: '#d97706', brightBlue: '#3b82f6', brightMagenta: '#a855f7', brightCyan: '#0891b2', brightWhite: '#52525b',
    },
  },
  dracula: {
    label: 'Dracula', light: false,
    theme: {
      background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', cursorAccent: '#282a36',
      selectionBackground: '#44475a', selectionForeground: '#f8f8f2',
      black: '#21222c', red: '#ff5555', green: '#50fa7b', yellow: '#f1fa8c', blue: '#bd93f9', magenta: '#ff79c6', cyan: '#8be9fd', white: '#f8f8f2',
      brightBlack: '#6272a4', brightRed: '#ff6e6e', brightGreen: '#69ff94', brightYellow: '#ffffa5', brightBlue: '#d6acff', brightMagenta: '#ff92df', brightCyan: '#a4ffff', brightWhite: '#ffffff',
    },
  },
  'tokyo-night': {
    label: 'Tokyo Night', light: false,
    theme: {
      background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', cursorAccent: '#1a1b26',
      selectionBackground: '#33467c', selectionForeground: '#c0caf5',
      black: '#15161e', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68', blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#7dcfff', white: '#a9b1d6',
      brightBlack: '#414868', brightRed: '#f7768e', brightGreen: '#9ece6a', brightYellow: '#e0af68', brightBlue: '#7aa2f7', brightMagenta: '#bb9af7', brightCyan: '#7dcfff', brightWhite: '#c0caf5',
    },
  },
  'one-dark': {
    label: 'One Dark', light: false,
    theme: {
      background: '#282c34', foreground: '#abb2bf', cursor: '#528bff', cursorAccent: '#282c34',
      selectionBackground: '#3e4451', selectionForeground: '#ffffff',
      black: '#3f4451', red: '#e06c75', green: '#98c379', yellow: '#e5c07b', blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#abb2bf',
      brightBlack: '#5c6370', brightRed: '#ef8891', brightGreen: '#a9d48a', brightYellow: '#f0d08c', brightBlue: '#7bbdf5', brightMagenta: '#d68ae8', brightCyan: '#6cc6d2', brightWhite: '#ffffff',
    },
  },
  'solarized-dark': {
    label: 'Solarized Dark', light: false,
    theme: {
      background: '#002b36', foreground: '#93a1a1', cursor: '#93a1a1', cursorAccent: '#002b36',
      selectionBackground: '#073642', selectionForeground: '#eee8d5',
      black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#eee8d5',
      brightBlack: '#586e75', brightRed: '#cb4b16', brightGreen: '#859900', brightYellow: '#b58900', brightBlue: '#839496', brightMagenta: '#6c71c4', brightCyan: '#93a1a1', brightWhite: '#fdf6e3',
    },
  },
  'solarized-light': {
    label: 'Solarized Light', light: true,
    theme: {
      background: '#fdf6e3', foreground: '#586e75', cursor: '#586e75', cursorAccent: '#fdf6e3',
      selectionBackground: '#eee8d5', selectionForeground: '#073642',
      black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900', blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#93a1a1',
      brightBlack: '#586e75', brightRed: '#cb4b16', brightGreen: '#586e75', brightYellow: '#657b83', brightBlue: '#657b83', brightMagenta: '#6c71c4', brightCyan: '#2aa198', brightWhite: '#002b36',
    },
  },
  monokai: {
    label: 'Monokai', light: false,
    theme: {
      background: '#272822', foreground: '#f8f8f2', cursor: '#f8f8f0', cursorAccent: '#272822',
      selectionBackground: '#49483e', selectionForeground: '#f8f8f2',
      black: '#272822', red: '#f92672', green: '#a6e22e', yellow: '#f4bf75', blue: '#66d9ef', magenta: '#ae81ff', cyan: '#a1efe4', white: '#f8f8f2',
      brightBlack: '#75715e', brightRed: '#f92672', brightGreen: '#a6e22e', brightYellow: '#f4bf75', brightBlue: '#66d9ef', brightMagenta: '#ae81ff', brightCyan: '#a1efe4', brightWhite: '#f9f8f5',
    },
  },
};

export function resolveTerminalTheme(id: TerminalThemeId, app: ResolvedTheme): TerminalTheme {
  if (id === 'auto') return TERMINAL_PRESETS[app === 'light' ? 'default-light' : 'default-dark'].theme;
  return (TERMINAL_PRESETS[id] ?? TERMINAL_PRESETS['default-dark']).theme;
}

export function isThemeMode(v: unknown): v is ThemeMode {
  return v === 'dark' || v === 'light' || v === 'system';
}
export function isAccent(v: unknown): v is AccentId {
  return ACCENTS.some((a) => a.id === v);
}
export function isTerminalThemeId(v: unknown): v is TerminalThemeId {
  return v === 'auto' || (typeof v === 'string' && v in TERMINAL_PRESETS);
}

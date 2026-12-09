import { create } from 'zustand';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';

export type DocKind = 'markdown' | 'pdf' | 'image' | 'text';

export interface DocFile {
  path: string;
  name: string;
  kind: DocKind;
  size: number;
  mtime: string;
}

export function rawUrl(projectId: string, rel: string): string {
  return `/api/projects/${projectId}/docs/raw?path=${encodeURIComponent(rel)}`;
}

export function kindOf(file: string): DocKind | null {
  const ext = file.toLowerCase().split('.').pop() ?? '';
  if (['md', 'markdown', 'mdx'].includes(ext)) return 'markdown';
  if (ext === 'pdf') return 'pdf';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext)) return 'image';
  if (['txt', 'log'].includes(ext)) return 'text';
  return null;
}

export function dirOf(rel: string): string {
  const i = rel.lastIndexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
}

/**
 * Resolve a link found in a document against the document's folder.
 * `/x` means the project root. Returns null for external links, anchors,
 * or paths that leave the project.
 */
export function resolveLink(baseDir: string, href: string): { path: string; hash: string } | null {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//') || href.startsWith('#')) return null;
  const hashAt = href.indexOf('#');
  const hash = hashAt >= 0 ? href.slice(hashAt + 1) : '';
  let p = (hashAt >= 0 ? href.slice(0, hashAt) : href).split('?')[0] ?? '';
  try { p = decodeURIComponent(p); } catch { /* keep as is */ }
  const parts = p.startsWith('/') ? [] : baseDir.split('/').filter(Boolean);
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (parts.length === 0) return null; parts.pop(); } else parts.push(seg);
  }
  return parts.length ? { path: parts.join('/'), hash } : null;
}

// --- viewer settings (browser only) ---

export type ReadingTheme = 'dark' | 'light' | 'sepia' | 'black';
export type ReadingWidth = 'narrow' | 'normal' | 'wide';
export type ReadingFont = 'sans' | 'serif' | 'mono';

export interface DocViewSettings {
  fontSize: number;
  theme: ReadingTheme;
  width: ReadingWidth;
  font: ReadingFont;
  lineHeight: number;
  /** Apply the reading theme's colors to PDFs (CSS filter) */
  pdfTint: boolean;
  toc: boolean;
}

export const FONT_MIN = 12;
export const FONT_MAX = 32;

const DEFAULTS: DocViewSettings = { fontSize: 16, theme: 'dark', width: 'normal', font: 'sans', lineHeight: 1.75, pdfTint: true, toc: true };
const KEY = 'ai-office:settings:docs';

function load(): DocViewSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<DocViewSettings>) };
      if (!(s.theme in READING_THEMES)) s.theme = DEFAULTS.theme;
      s.fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, Number(s.fontSize) || DEFAULTS.fontSize));
      return s;
    }
  } catch { /* ignore */ }
  return { ...DEFAULTS };
}

export const useDocSettings = create<DocViewSettings & { set(patch: Partial<DocViewSettings>): void }>((set, get) => ({
  ...load(),
  set(patch) {
    set(patch);
    const { set: _s, ...rest } = { ...get(), ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(rest)); } catch { /* ignore */ }
  },
}));

export interface ReadingColors {
  label: string;
  bg: string;
  fg: string;
  muted: string;
  border: string;
  codeBg: string;
  link: string;
  heading: string;
  /** CSS filter for PDFs so they match the theme */
  pdfFilter: string;
}

/** Absolute colors: the reading area must not flip with the app's light/dark variables. */
export const READING_THEMES: Record<ReadingTheme, ReadingColors> = {
  dark: { label: '다크', bg: '#1c1c1f', fg: '#d6d6db', muted: '#8b8b94', border: '#34343a', codeBg: '#26262b', link: '#8ab4ff', heading: '#f2f2f5', pdfFilter: 'invert(0.88) hue-rotate(180deg)' },
  light: { label: '라이트', bg: '#ffffff', fg: '#24292f', muted: '#6e7781', border: '#d8dee4', codeBg: '#f3f4f6', link: '#0969da', heading: '#111418', pdfFilter: 'none' },
  sepia: { label: '세피아', bg: '#f4ecd8', fg: '#433422', muted: '#7d6a50', border: '#dccfb0', codeBg: '#ebe0c5', link: '#8a4b0f', heading: '#2e2213', pdfFilter: 'sepia(0.45) brightness(0.96)' },
  black: { label: '블랙', bg: '#000000', fg: '#e8e8e8', muted: '#9a9a9a', border: '#2a2a2a', codeBg: '#141414', link: '#ffd479', heading: '#ffffff', pdfFilter: 'invert(1) hue-rotate(180deg)' },
};

export const WIDTHS: Record<ReadingWidth, { label: string; css: string }> = {
  narrow: { label: '좁게', css: '680px' },
  normal: { label: '보통', css: '880px' },
  wide: { label: '넓게', css: '100%' },
};

export const FONTS: Record<ReadingFont, { label: string; css: string }> = {
  sans: { label: '고딕', css: "'Pretendard Variable', 'Pretendard', system-ui, sans-serif" },
  serif: { label: '명조', css: "'Noto Serif KR', 'Nanum Myeongjo', 'Batang', Georgia, serif" },
  mono: { label: '고정폭', css: "'JetBrains Mono', 'D2Coding', ui-monospace, monospace" },
};

// --- markdown ---

export interface Heading { id: string; text: string; level: number }

function slug(text: string, used: Map<string, number>): string {
  const base = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-') || 'section';
  const n = used.get(base) ?? 0;
  used.set(base, n + 1);
  return n ? `${base}-${n}` : base;
}

const marked = new Marked({ gfm: true, breaks: false });

/**
 * Render markdown to sanitized HTML. Relative images point at the raw file API;
 * relative links to other documents get `data-doc` so the viewer can open them.
 */
export function renderMarkdown(src: string, projectId: string, docPath: string): { html: string; headings: Heading[] } {
  const dirty = marked.parse(src.replace(/^﻿/, ''), { async: false });
  const clean = DOMPurify.sanitize(dirty, { USE_PROFILES: { html: true }, ADD_ATTR: ['target'] });
  const doc = new DOMParser().parseFromString(`<div>${clean}</div>`, 'text/html');
  const root = doc.body.firstElementChild as HTMLElement;
  const baseDir = dirOf(docPath);

  for (const img of Array.from(root.querySelectorAll('img'))) {
    const src0 = img.getAttribute('src') ?? '';
    const r = resolveLink(baseDir, src0);
    if (r) { img.setAttribute('src', rawUrl(projectId, r.path)); img.setAttribute('data-doc', r.path); }
    img.setAttribute('loading', 'lazy');
  }
  for (const a of Array.from(root.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#')) { a.setAttribute('data-anchor', href.slice(1)); continue; }
    const r = resolveLink(baseDir, href);
    if (r && kindOf(r.path)) {
      a.setAttribute('data-doc', r.path);
      if (r.hash) a.setAttribute('data-anchor', r.hash);
    } else if (/^https?:/i.test(href)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
  }
  const used = new Map<string, number>();
  const headings: Heading[] = [];
  for (const h of Array.from(root.querySelectorAll('h1,h2,h3,h4'))) {
    const text = h.textContent ?? '';
    const id = slug(text, used);
    h.id = id;
    headings.push({ id, text, level: Number(h.tagName[1]) });
  }
  for (const t of Array.from(root.querySelectorAll('table'))) {
    const wrap = doc.createElement('div');
    wrap.className = 'doc-table';
    t.replaceWith(wrap);
    wrap.appendChild(t);
  }
  return { html: root.innerHTML, headings };
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

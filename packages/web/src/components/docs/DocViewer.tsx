import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  FONT_MAX, FONT_MIN, FONTS, READING_THEMES, WIDTHS, kindOf, rawUrl, renderMarkdown, useDocSettings,
  type DocFile, type Heading, type ReadingColors, type ReadingFont, type ReadingTheme, type ReadingWidth,
} from '../../lib/docs';
import { ImageView } from './ImageView';

interface Props {
  projectId: string;
  path: string;
  /** List used for previous / next */
  files: DocFile[];
  onNavigate(path: string): void;
  onClose(): void;
}

const PDF_ZOOMS = ['page-width', '50', '75', '100', '125', '150', '200', '300'] as const;
type PdfZoom = (typeof PDF_ZOOMS)[number];

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

/** Full-screen document viewer: markdown, PDF, images and text with reading settings. */
export function DocViewer({ projectId, path, files, onNavigate, onClose }: Props) {
  const s = useDocSettings();
  const theme = READING_THEMES[s.theme];
  const kind = kindOf(path) ?? 'text';
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [pendingAnchor, setPendingAnchor] = useState<string | null>(null);
  const [activeHeading, setActiveHeading] = useState<string | null>(null);
  const [pdfZoom, setPdfZoom] = useState<PdfZoom>('page-width');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const index = files.findIndex((f) => f.path === path);
  const prev = index > 0 ? files[index - 1] : undefined;
  const next = index >= 0 && index < files.length - 1 ? files[index + 1] : undefined;
  const url = rawUrl(projectId, path);
  const name = path.split('/').pop() ?? path;

  // load text documents
  useEffect(() => {
    setText(null); setError(null);
    if (kind !== 'markdown' && kind !== 'text') return;
    let alive = true;
    fetch(url, { credentials: 'same-origin', cache: 'no-store' })
      .then(async (r) => { if (!r.ok) throw new Error((await r.text()) || String(r.status)); return r.text(); })
      .then((t) => { if (alive) setText(t); })
      .catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [url, kind, reload]);

  const rendered = useMemo<{ html: string; headings: Heading[] } | null>(
    () => (kind === 'markdown' && text !== null ? renderMarkdown(text, projectId, path) : null),
    [kind, text, projectId, path],
  );

  // new document: back to top (or to the anchor a link asked for)
  useEffect(() => {
    if (!rendered && kind !== 'text') return;
    const el = scrollRef.current;
    if (!el) return;
    if (pendingAnchor) {
      document.getElementById(pendingAnchor)?.scrollIntoView({ block: 'start' });
      setPendingAnchor(null);
    } else el.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendered, path]);

  useEffect(() => { rootRef.current?.focus(); }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen().catch(() => {});
  }, []);

  const close = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    onClose();
  }, [onClose]);

  const bumpFont = useCallback((d: number) => {
    const cur = useDocSettings.getState().fontSize;
    useDocSettings.getState().set({ fontSize: Math.min(FONT_MAX, Math.max(FONT_MIN, cur + d)) });
  }, []);

  const bumpPdf = useCallback((d: number) => {
    setPdfZoom((z) => {
      const i = PDF_ZOOMS.indexOf(z);
      const j = z === 'page-width' ? (d > 0 ? 4 : 2) : Math.min(PDF_ZOOMS.length - 1, Math.max(1, i + d));
      return PDF_ZOOMS[j] ?? z;
    });
  }, []);

  // keyboard: Esc close, ←/→ previous/next, +/- size, F full screen, T contents
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      if (e.key === 'Escape') {
        if (lightbox) { setLightbox(null); e.preventDefault(); return; }
        if (settingsOpen) { setSettingsOpen(false); e.preventDefault(); return; }
        e.preventDefault(); close(); return;
      }
      if (lightbox || kind === 'image') return; // the image view handles its own keys
      if (e.altKey || e.metaKey) return;
      const ctrl = e.ctrlKey;
      if (!ctrl && e.key === 'ArrowLeft' && prev) { e.preventDefault(); onNavigate(prev.path); }
      else if (!ctrl && e.key === 'ArrowRight' && next) { e.preventDefault(); onNavigate(next.path); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); if (kind === 'pdf') bumpPdf(1); else bumpFont(1); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); if (kind === 'pdf') bumpPdf(-1); else bumpFont(-1); }
      else if (!ctrl && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); toggleFullscreen(); }
      else if (!ctrl && (e.key === 't' || e.key === 'T') && kind === 'markdown') { e.preventDefault(); s.set({ toc: !s.toc }); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [lightbox, settingsOpen, kind, prev, next, onNavigate, close, bumpFont, bumpPdf, toggleFullscreen, s]);

  // markdown links and images
  const onContentClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const img = t.closest('img');
    if (img) {
      e.preventDefault();
      setLightbox(img.getAttribute('src'));
      return;
    }
    const a = t.closest('a');
    if (!a) return;
    const doc = a.getAttribute('data-doc');
    const anchor = a.getAttribute('data-anchor');
    if (doc) {
      e.preventDefault();
      if (kindOf(doc) === 'image') { setLightbox(rawUrl(projectId, doc)); return; }
      if (doc === path) { if (anchor) document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      setPendingAnchor(anchor);
      onNavigate(doc);
    } else if (anchor) {
      e.preventDefault();
      document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const onScroll = () => {
    if (!rendered?.headings.length || !scrollRef.current) return;
    const top = scrollRef.current.scrollTop + 90;
    let current: string | null = null;
    for (const h of rendered.headings) {
      const el = document.getElementById(h.id);
      if (el && el.offsetTop <= top) current = h.id; else if (el) break;
    }
    setActiveHeading(current);
  };

  const proseStyle = {
    '--doc-fg': theme.fg, '--doc-muted': theme.muted, '--doc-border': theme.border, '--doc-code-bg': theme.codeBg,
    '--doc-link': theme.link, '--doc-heading': theme.heading, '--doc-bg': theme.bg,
    fontSize: `${s.fontSize}px`, lineHeight: s.lineHeight, fontFamily: FONTS[s.font].css,
    maxWidth: WIDTHS[s.width].css,
  } as CSSProperties;

  const showToc = kind === 'markdown' && s.toc && (rendered?.headings.length ?? 0) > 1;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`문서 보기: ${name}`}
      className="fixed inset-0 z-[100] flex flex-col outline-none"
      style={{ background: theme.bg, color: theme.fg }}
    >
      {/* toolbar */}
      <div className="relative flex flex-wrap md:flex-nowrap items-center gap-2 min-h-12 md:h-12 py-2 md:py-0 px-3 md:px-4 shrink-0 border-b" style={{ borderColor: theme.border }}>
        <Btn t={theme} onClick={close} title="닫기 (Esc)" aria-label="닫기">✕</Btn>
        <Btn t={theme} onClick={() => prev && onNavigate(prev.path)} disabled={!prev} title={prev ? `이전: ${prev.name} (←)` : '이전 문서 없음'} aria-label="이전 문서">‹</Btn>
        <Btn t={theme} onClick={() => next && onNavigate(next.path)} disabled={!next} title={next ? `다음: ${next.name} (→)` : '다음 문서 없음'} aria-label="다음 문서">›</Btn>
        <div className="min-w-[40%] md:min-w-0 flex-1 px-2">
          <div className="text-[15px] font-semibold truncate leading-tight" style={{ color: theme.heading }} data-testid="doc-title">{name}</div>
          <div className="text-[12px] font-mono truncate leading-tight" style={{ color: theme.muted }}>
            {path}{index >= 0 && files.length > 1 ? `  ·  ${index + 1}/${files.length}` : ''}
          </div>
        </div>

        {(kind === 'markdown' || kind === 'text') && (
          <div className="flex items-center gap-1" role="group" aria-label="글자 크기">
            <Btn t={theme} onClick={() => bumpFont(-1)} disabled={s.fontSize <= FONT_MIN} title="글자 작게 (-)" aria-label="글자 작게"><span className="text-[13px]">가</span>−</Btn>
            <span className="w-9 text-center text-[13px] tabular-nums" style={{ color: theme.muted }} data-testid="doc-font-size">{s.fontSize}px</span>
            <Btn t={theme} onClick={() => bumpFont(1)} disabled={s.fontSize >= FONT_MAX} title="글자 크게 (+)" aria-label="글자 크게"><span className="text-[15px]">가</span>+</Btn>
          </div>
        )}
        {kind === 'pdf' && (
          <>
            <select
              value={pdfZoom}
              onChange={(e) => setPdfZoom(e.target.value as PdfZoom)}
              aria-label="PDF 확대"
              className="h-8 px-2.5 rounded-md text-[14px] border bg-transparent"
              style={{ borderColor: theme.border, color: theme.fg }}
            >
              {PDF_ZOOMS.map((z) => <option key={z} value={z} style={{ color: '#000' }}>{z === 'page-width' ? '폭 맞춤' : `${z}%`}</option>)}
            </select>
            <Btn t={theme} onClick={() => s.set({ pdfTint: !s.pdfTint })} aria-pressed={s.pdfTint} title="PDF에도 읽기 테마 색을 입힙니다 (이미지 색도 함께 바뀜)">
              {s.pdfTint ? '테마 색' : '원본 색'}
            </Btn>
          </>
        )}

        <div className="md:relative">
          <Btn t={theme} onClick={() => setSettingsOpen((v) => !v)} aria-expanded={settingsOpen} title="보기 설정">보기 설정</Btn>
          {settingsOpen && <SettingsPopover t={theme} kind={kind} onClose={() => setSettingsOpen(false)} />}
        </div>
        <div className="hidden md:flex items-center gap-1 ml-1" role="group" aria-label="읽기 테마">
          {(Object.keys(READING_THEMES) as ReadingTheme[]).map((id) => (
            <button
              key={id}
              onClick={() => s.set({ theme: id })}
              aria-pressed={s.theme === id}
              title={`${READING_THEMES[id].label} 테마`}
              aria-label={`${READING_THEMES[id].label} 테마`}
              className="w-6 h-6 rounded-full border-2 text-[12px] font-bold"
              style={{
                background: READING_THEMES[id].bg, color: READING_THEMES[id].fg,
                borderColor: s.theme === id ? theme.link : theme.border,
              }}
            >가</button>
          ))}
        </div>
        {kind === 'markdown' && (
          <Btn t={theme} onClick={() => s.set({ toc: !s.toc })} aria-pressed={s.toc} title="목차 (T)">목차</Btn>
        )}
        <Btn t={theme} onClick={() => setReload((n) => n + 1)} title="다시 읽기" aria-label="다시 읽기">↻</Btn>
        <a href={url} target="_blank" rel="noopener noreferrer" title="새 탭에서 원본 열기" className="h-8 px-2.5 rounded-md inline-flex items-center text-[14px] border hover:opacity-80" style={{ borderColor: theme.border, color: theme.fg }}>원본</a>
        <Btn t={theme} onClick={toggleFullscreen} title="브라우저 전체 화면 (F)" aria-pressed={isFullscreen}>{isFullscreen ? '전체 화면 끝' : '전체 화면'}</Btn>
      </div>

      {/* body */}
      <div className="flex-1 flex min-h-0">
        {showToc && rendered && (
          <nav aria-label="목차" className="w-64 shrink-0 overflow-auto border-r py-4 px-2 hidden lg:block" style={{ borderColor: theme.border }}>
            {rendered.headings.map((h) => (
              <button
                key={h.id}
                onClick={() => document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="block w-full text-left truncate rounded-md px-2 py-1.5 text-[14px] hover:opacity-100"
                style={{
                  paddingLeft: `${8 + (h.level - 1) * 12}px`,
                  color: activeHeading === h.id ? theme.link : theme.muted,
                  background: activeHeading === h.id ? theme.codeBg : 'transparent',
                  fontWeight: h.level <= 2 ? 600 : 400,
                }}
                title={h.text}
              >{h.text}</button>
            ))}
          </nav>
        )}

        <div className="flex-1 min-w-0 relative">
          {error && <div className="p-4 md:p-8 text-[15px]" style={{ color: '#f87171' }}>문서를 읽지 못했습니다: {error}</div>}

          {kind === 'markdown' && !error && (
            <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-auto">
              {rendered
                ? <article className="doc-prose mx-auto px-4 md:px-8 py-6 md:py-10" style={proseStyle} onClick={onContentClick} dangerouslySetInnerHTML={{ __html: rendered.html }} data-testid="doc-markdown" />
                : <div className="p-8 text-[14px]" style={{ color: theme.muted }}>불러오는 중…</div>}
            </div>
          )}

          {kind === 'text' && !error && (
            <div ref={scrollRef} className="h-full overflow-auto">
              <pre
                className="mx-auto px-4 md:px-8 py-6 md:py-10 whitespace-pre-wrap break-words"
                style={{ ...proseStyle, fontFamily: FONTS.mono.css, fontSize: `${s.fontSize * 0.9}px`, margin: '0 auto' }}
                data-testid="doc-text"
              >{text ?? '불러오는 중…'}</pre>
            </div>
          )}

          {kind === 'pdf' && (
            <iframe
              key={`${url}-${pdfZoom}-${reload}`}
              src={`${url}#${pdfZoom === 'page-width' ? 'view=FitH' : `zoom=${pdfZoom}`}`}
              title={name}
              className="w-full h-full border-0"
              style={{ filter: s.pdfTint ? theme.pdfFilter : 'none', background: '#fff' }}
              data-testid="doc-pdf"
            />
          )}

          {kind === 'image' && <ImageView key={`${url}-${reload}`} src={url} alt={name} theme={theme} onPrev={prev ? () => onNavigate(prev.path) : undefined} onNext={next ? () => onNavigate(next.path) : undefined} />}
        </div>
      </div>

      {lightbox && (
        <div className="absolute inset-0 z-10 flex flex-col" style={{ background: theme.bg }}>
          <div className="flex items-center gap-2 h-12 px-4 border-b shrink-0" style={{ borderColor: theme.border }}>
            <Btn t={theme} onClick={() => setLightbox(null)} title="이미지 닫기 (Esc)" aria-label="이미지 닫기">✕</Btn>
            <span className="text-[14px] truncate" style={{ color: theme.muted }}>이미지 크게 보기</span>
          </div>
          <div className="flex-1 min-h-0"><ImageView src={lightbox} alt="" theme={theme} /></div>
        </div>
      )}
    </div>
  );
}

function SettingsPopover({ t, kind, onClose }: { t: ReadingColors; kind: string; onClose(): void }) {
  const s = useDocSettings();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);
  const textual = kind === 'markdown' || kind === 'text';
  return (
    <div ref={ref} role="dialog" aria-label="보기 설정" className="absolute right-3 top-full mt-1 md:mt-0 md:right-0 md:top-10 z-20 w-[min(18rem,calc(100vw-24px))] rounded-lg border shadow-2xl p-4 space-y-4 text-[14px]" style={{ background: t.bg, borderColor: t.border, color: t.fg }}>
      <Row label="읽기 테마" t={t}>
        {(Object.keys(READING_THEMES) as ReadingTheme[]).map((id) => (
          <Chip key={id} t={t} on={s.theme === id} onClick={() => s.set({ theme: id })}>{READING_THEMES[id].label}</Chip>
        ))}
      </Row>
      <Row label={`글자 크기 ${s.fontSize}px`} t={t}>
        <input type="range" min={FONT_MIN} max={FONT_MAX} value={s.fontSize} onChange={(e) => s.set({ fontSize: Number(e.target.value) })} disabled={!textual} className="w-full" aria-label="글자 크기" />
      </Row>
      <Row label="글꼴" t={t}>
        {(Object.keys(FONTS) as ReadingFont[]).map((id) => <Chip key={id} t={t} on={s.font === id} onClick={() => s.set({ font: id })} disabled={kind === 'text'}>{FONTS[id].label}</Chip>)}
      </Row>
      <Row label="본문 너비" t={t}>
        {(Object.keys(WIDTHS) as ReadingWidth[]).map((id) => <Chip key={id} t={t} on={s.width === id} onClick={() => s.set({ width: id })}>{WIDTHS[id].label}</Chip>)}
      </Row>
      <Row label="줄 간격" t={t}>
        {[1.5, 1.75, 2].map((v) => <Chip key={v} t={t} on={s.lineHeight === v} onClick={() => s.set({ lineHeight: v })}>{v === 1.5 ? '좁게' : v === 1.75 ? '보통' : '넓게'}</Chip>)}
      </Row>
      <Row label="PDF" t={t}>
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={s.pdfTint} onChange={(e) => s.set({ pdfTint: e.target.checked })} />
          PDF에도 테마 색 입히기
        </label>
      </Row>
      <p className="text-[12px] leading-4" style={{ color: t.muted }}>단축키: Esc 닫기 · ←/→ 이전/다음 · +/− 글자 크기 · F 전체 화면 · T 목차</p>
    </div>
  );
}

function Row({ label, t, children }: { label: string; t: ReadingColors; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] font-medium" style={{ color: t.muted }}>{label}</div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function Chip({ t, on, onClick, disabled, children }: { t: ReadingColors; on: boolean; onClick(): void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className="h-7 px-2.5 rounded-md border text-[13px] disabled:opacity-40"
      style={{ borderColor: on ? t.link : t.border, color: on ? t.link : t.fg, background: on ? t.codeBg : 'transparent' }}
    >{children}</button>
  );
}

function Btn({ t, children, ...rest }: { t: ReadingColors; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className="h-8 min-w-8 px-2.5 rounded-md inline-flex items-center justify-center gap-0.5 text-[14px] border hover:opacity-80 disabled:opacity-30 disabled:cursor-default"
      style={{ borderColor: t.border, color: t.fg, background: rest['aria-pressed'] ? t.codeBg : 'transparent' }}
    >{children}</button>
  );
}

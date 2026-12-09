import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReadingColors } from '../../lib/docs';

interface Props {
  src: string;
  alt: string;
  theme: ReadingColors;
  onPrev?: () => void;
  onNext?: () => void;
}

type Bg = 'theme' | 'checker' | 'white' | 'black';
const MIN = 0.05;
const MAX = 16;

/** Zoomable image: wheel zooms around the cursor, drag pans, 0 fits, 1 shows actual size. */
export function ImageView({ src, alt, theme, onPrev, onNext }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  /** null = fit to window */
  const [zoom, setZoom] = useState<number | null>(null);
  const [bg, setBg] = useState<Bg>('theme');
  const [failed, setFailed] = useState(false);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitScale = natural && box.w && box.h ? Math.min(1, (box.w - 48) / natural.w, (box.h - 48) / natural.h) : 1;
  const scale = zoom ?? fitScale;

  /** Zoom to `next`, keeping the point under (cx, cy) (box coordinates) still. */
  const zoomTo = useCallback((nextScale: number, cx?: number, cy?: number) => {
    const el = boxRef.current;
    if (!el || !natural) return;
    const z = Math.min(MAX, Math.max(MIN, nextScale));
    const px = cx ?? el.clientWidth / 2;
    const py = cy ?? el.clientHeight / 2;
    const oldW = Math.max(el.clientWidth, natural.w * scale);
    const oldH = Math.max(el.clientHeight, natural.h * scale);
    const newW = Math.max(el.clientWidth, natural.w * z);
    const newH = Math.max(el.clientHeight, natural.h * z);
    const rx = (el.scrollLeft + px) / oldW;
    const ry = (el.scrollTop + py) / oldH;
    pendingScroll.current = { left: rx * newW - px, top: ry * newH - py };
    setZoom(z);
  }, [natural, scale]);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (el && pendingScroll.current) {
      el.scrollLeft = pendingScroll.current.left;
      el.scrollTop = pendingScroll.current.top;
      pendingScroll.current = null;
    }
  }, [zoom]);

  // wheel needs a non-passive listener to stop page scrolling
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomTo(scale * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scale, zoomTo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (e.altKey || e.metaKey) return;
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(scale * 1.25); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomTo(scale / 1.25); }
      else if (e.key === '0') { e.preventDefault(); setZoom(null); }
      else if (e.key === '1') { e.preventDefault(); zoomTo(1); }
      else if (e.key === 'ArrowLeft' && onPrev && !e.ctrlKey) { e.preventDefault(); onPrev(); }
      else if (e.key === 'ArrowRight' && onNext && !e.ctrlKey) { e.preventDefault(); onNext(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [scale, zoomTo, onPrev, onNext]);

  const onPointerDown = (e: React.PointerEvent) => {
    const el = boxRef.current;
    if (!el || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const el = boxRef.current;
    if (!el || !drag.current) return;
    el.scrollLeft = drag.current.left - (e.clientX - drag.current.x);
    el.scrollTop = drag.current.top - (e.clientY - drag.current.y);
  };
  const endDrag = () => { drag.current = null; };

  const bgStyle: React.CSSProperties = bg === 'checker'
    ? { backgroundColor: '#fff', backgroundImage: 'linear-gradient(45deg,#ddd 25%,transparent 25%),linear-gradient(-45deg,#ddd 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ddd 75%),linear-gradient(-45deg,transparent 75%,#ddd 75%)', backgroundSize: '20px 20px', backgroundPosition: '0 0,0 10px,10px -10px,-10px 0' }
    : { background: bg === 'white' ? '#fff' : bg === 'black' ? '#000' : theme.bg };

  const w = natural ? natural.w * scale : undefined;
  const h = natural ? natural.h * scale : undefined;
  const btn = 'h-9 min-w-9 md:h-7 md:min-w-7 px-2 rounded-md border text-[13px] hover:opacity-80';
  const btnStyle = { borderColor: theme.border, color: theme.fg, background: theme.bg };

  return (
    <div className="relative h-full">
      <div
        ref={boxRef}
        className="h-full overflow-auto select-none"
        style={{ ...bgStyle, cursor: drag.current ? 'grabbing' : 'grab' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={(e) => {
          const r = boxRef.current?.getBoundingClientRect();
          if (zoom === null && r) zoomTo(Math.max(1, fitScale * 2), e.clientX - r.left, e.clientY - r.top);
          else setZoom(null);
        }}
        data-testid="doc-image"
      >
        <div
          className="flex items-center justify-center"
          style={{ width: w ? Math.max(box.w, w) : '100%', height: h ? Math.max(box.h, h) : '100%' }}
        >
          {failed
            ? <div className="text-[15px]" style={{ color: theme.muted }}>이미지를 불러오지 못했습니다</div>
            : (
              <img
                src={src}
                alt={alt}
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  setNatural({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
                }}
                onError={() => setFailed(true)}
                style={{ width: w, height: h, maxWidth: 'none', imageRendering: scale >= 3 ? 'pixelated' : 'auto' }}
              />
            )}
        </div>
      </div>

      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-16px)] flex flex-wrap md:flex-nowrap justify-center items-center gap-1 rounded-lg border p-1.5 shadow-xl" style={{ background: theme.bg, borderColor: theme.border }}>
        <button className={btn} style={btnStyle} onClick={() => zoomTo(scale / 1.25)} aria-label="축소" title="축소 (-)">−</button>
        <span className="w-14 text-center text-[13px] tabular-nums" style={{ color: theme.muted }} data-testid="image-zoom">{Math.round(scale * 100)}%</span>
        <button className={btn} style={btnStyle} onClick={() => zoomTo(scale * 1.25)} aria-label="확대" title="확대 (+)">+</button>
        <button className={btn} style={{ ...btnStyle, borderColor: zoom === null ? theme.link : theme.border }} onClick={() => setZoom(null)} title="창에 맞춤 (0)">맞춤</button>
        <button className={btn} style={btnStyle} onClick={() => zoomTo(1)} title="실제 크기 (1)">1:1</button>
        <span className="hidden md:inline-block mx-1.5 w-px h-4" style={{ background: theme.border }} />
        {(['theme', 'checker', 'white', 'black'] as Bg[]).map((b) => (
          <button key={b} className={btn} style={{ ...btnStyle, borderColor: bg === b ? theme.link : theme.border }} onClick={() => setBg(b)} title="배경">
            {b === 'theme' ? '테마' : b === 'checker' ? '격자' : b === 'white' ? '흰색' : '검정'}
          </button>
        ))}
        {natural && <span className="hidden md:inline ml-1.5 mr-1 text-[12px] tabular-nums" style={{ color: theme.muted }}>{natural.w}×{natural.h}</span>}
      </div>
    </div>
  );
}

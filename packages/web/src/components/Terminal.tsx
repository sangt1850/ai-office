import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import '@xterm/xterm/css/xterm.css';
import { useSettingsStore } from '../stores/settings';
import { api } from '../api/client';
import { onWsMessage, onWsOpen, wsSend } from '../lib/ws';
import { resolveTerminalTheme } from '../lib/themes';

interface Props {
  ptyId: string;
  projectId: string;
  visible: boolean;
}

const EXITED_NOTE = '\r\n\x1b[90m[터미널이 종료되었습니다]\x1b[0m\r\n';

function sendInput(ptyId: string, data: string): void {
  wsSend({ type: 'pty.input', ptyId, data });
}

const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

/** Path text as a terminal drag-and-drop would give it: quoted only when it has spaces. */
function pathForPaste(p: string): string {
  return /\s/.test(p) ? `"${p}"` : p;
}

export function Terminal({ ptyId, projectId, visible }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const ptyIdRef = useRef(ptyId);
  ptyIdRef.current = ptyId;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const settings = useSettingsStore((s) => s.terminal);
  const terminalThemeId = useSettingsStore((s) => s.appearance.terminalTheme);
  const appTheme = useSettingsStore((s) => s.resolvedTheme);
  const termTheme = resolveTerminalTheme(terminalThemeId, appTheme);
  const termThemeRef = useRef(termTheme);
  termThemeRef.current = termTheme;
  // Last size sent to the pty; resize only when it actually changes (each resize makes claude redraw)
  const sentSizeRef = useRef<{ cols: number; rows: number } | null>(null);
  // Image paste progress, shown over the terminal (never written into it: claude owns the screen)
  const [pasteNote, setPasteNote] = useState<{ text: string; error: boolean } | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showNote = (text: string, error = false, ms = 0): void => {
    clearTimeout(noteTimer.current);
    setPasteNote({ text, error });
    if (ms > 0) noteTimer.current = setTimeout(() => setPasteNote(null), ms);
  };
  const showNoteRef = useRef(showNote);
  showNoteRef.current = showNote;

  /** Fit xterm to its container and tell the pty the new size, so both always agree. */
  const syncSize = (): void => {
    const el = containerRef.current;
    const term = termRef.current;
    const fit = fitRef.current;
    // Skip when hidden (own tab or a parent tab) — 0 dimensions corrupt the terminal
    if (!visibleRef.current || !el || !term || !fit || el.clientWidth < 20 || el.clientHeight < 20) return;
    fit.fit();
    const prev = sentSizeRef.current;
    if (prev && prev.cols === term.cols && prev.rows === term.rows) return;
    sentSizeRef.current = { cols: term.cols, rows: term.rows };
    wsSend({ type: 'pty.resize', ptyId: ptyIdRef.current, cols: term.cols, rows: term.rows });
  };
  const syncSizeRef = useRef(syncSize);
  syncSizeRef.current = syncSize;

  // Create xterm instance once per ptyId
  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      cursorBlink: settings.cursorBlink,
      cursorStyle: settings.cursorStyle,
      cursorWidth: 2,
      fontSize: settings.fontSize,
      fontFamily: settings.fontFamily,
      fontWeight: '400',
      fontWeightBold: '600',
      lineHeight: settings.lineHeight,
      letterSpacing: 0.3,
      theme: termThemeRef.current,
      scrollback: settings.scrollback,
      allowProposedApi: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // Character widths as Claude Code computes them (Korean, emoji, symbols like ✻ ⏺). With xterm's
    // default Unicode 6 table they disagree, the cursor lands on the wrong cell and text shifts or vanishes.
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    term.open(containerRef.current);
    termRef.current = term;
    fitRef.current = fit;
    sentSizeRef.current = null;

    // Ctrl+C copies a selection; Ctrl+V is left to the browser's paste event (handled below)
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
      // e.code, not e.key: with the Korean IME on, e.key can be 'ㅊ' / 'ㅍ'
      if (ctrl && e.code === 'KeyC' && term.hasSelection()) {
        navigator.clipboard?.writeText(term.getSelection()).catch(() => {});
        term.clearSelection();
        return false; // no SIGINT
      }
      // Returning false (without preventDefault) skips xterm's ^V and lets the browser fire 'paste'.
      // That event works without clipboard permissions, so it also works over remote http.
      if (ctrl && e.code === 'KeyV') return false;
      return true;
    });

    // Paste: text goes through xterm (bracketed paste keeps a multi-line paste as one input).
    // An image-only clipboard is uploaded and its file path is pasted, as a drag-and-drop would.
    const pasteImage = async (file: File): Promise<void> => {
      showNoteRef.current('이미지 붙여넣는 중…');
      try {
        const data = await blobToBase64(file);
        const result = await api<{ path: string; absolutePath: string }>(
          `/api/projects/${projectId}/upload-image`,
          { method: 'POST', body: JSON.stringify({ data, ext: IMAGE_EXT[file.type] ?? 'png' }) },
        );
        term.paste(pathForPaste(result.absolutePath));
        showNoteRef.current('이미지를 붙여넣었습니다', false, 1500);
      } catch (err) {
        showNoteRef.current(`이미지 붙여넣기 실패: ${err instanceof Error ? err.message : String(err)}`, true, 4000);
      }
    };
    const onPaste = (e: ClipboardEvent): void => {
      const dt = e.clipboardData;
      if (!dt || dt.getData('text/plain')) return; // text: xterm's own paste handler
      const image = [...dt.items].find((i) => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
      if (!image) return;
      e.preventDefault();
      e.stopPropagation();
      void pasteImage(image);
    };
    // Capture phase: runs before xterm's handler on its inner textarea
    const host = containerRef.current;
    host.addEventListener('paste', onPaste, true);

    term.onData((data) => sendInput(ptyIdRef.current, data));

    // Debounced: layout jitter or dragging must not send a burst of SIGWINCH redraws
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => syncSizeRef.current(), 80);
    });
    ro.observe(containerRef.current);

    // Output: replay recent output on attach, then stream. Re-attach after reconnects.
    const offMsg = onWsMessage((msg) => {
      if (msg['ptyId'] !== ptyIdRef.current) return;
      if (msg.type === 'pty.replay') {
        // The server sends the current screen (not raw history) at the pty's size: restore it at that
        // size, then fit to this view (xterm reflows) and tell the pty if the size differs.
        term.reset();
        const cols = msg['cols'];
        const rows = msg['rows'];
        if (typeof cols === 'number' && typeof rows === 'number' && cols >= 2 && rows >= 2) term.resize(cols, rows);
        const data = msg['data'];
        if (typeof data === 'string' && data) term.write(data);
        if (msg['alive'] === false) term.write(EXITED_NOTE);
        term.write('', () => {
          sentSizeRef.current = typeof cols === 'number' && typeof rows === 'number' ? { cols, rows } : null;
          syncSizeRef.current();
        });
      } else if (msg.type === 'pty.output') {
        const data = msg['data'];
        if (typeof data === 'string') term.write(data);
      }
    });
    const attach = () => { wsSend({ type: 'pty.attach', ptyId: ptyIdRef.current }); };
    const offOpen = onWsOpen(attach);
    attach();
    // Fit once the layout has settled (the replay handler fits again after restoring)
    let lateFit: ReturnType<typeof setTimeout> | undefined;
    requestAnimationFrame(() => {
      syncSizeRef.current();
      lateFit = setTimeout(() => syncSizeRef.current(), 100);
    });

    return () => {
      offMsg();
      offOpen();
      host.removeEventListener('paste', onPaste, true);
      clearTimeout(noteTimer.current);
      wsSend({ type: 'pty.detach', ptyId: ptyIdRef.current });
      ro.disconnect();
      clearTimeout(resizeTimer);
      clearTimeout(lateFit);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [ptyId]);

  // Apply settings changes to existing xterm instance
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = settings.fontSize;
    term.options.fontFamily = settings.fontFamily;
    term.options.lineHeight = settings.lineHeight;
    term.options.cursorStyle = settings.cursorStyle;
    term.options.cursorBlink = settings.cursorBlink;
    term.options.scrollback = settings.scrollback;
    if (visibleRef.current) {
      requestAnimationFrame(() => syncSizeRef.current());
    }
  }, [settings]);

  // Terminal color theme changes apply live (no resize needed)
  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.theme = termTheme;
  }, [termTheme]);

  // Re-fit + sync pty size when tab becomes visible again
  useEffect(() => {
    if (visible && fitRef.current && termRef.current) {
      // Delay to let display:block take effect so dimensions are correct
      requestAnimationFrame(() => {
        // Fit and send the size to the server only if it changed while hidden
        syncSizeRef.current();
        const term = termRef.current;
        // Don't steal focus from an input (e.g. renaming a tab)
        const ae = document.activeElement;
        const typing = ae instanceof HTMLInputElement || ae instanceof HTMLTextAreaElement || ae instanceof HTMLSelectElement;
        if (!typing) term?.focus();
      });
    }
  }, [visible, ptyId]);

  return (
    <div
      className="h-full w-full p-2"
      data-testid="terminal-frame"
      style={{ display: visible ? 'block' : 'none', backgroundColor: termTheme.background }}
    >
      <div className="relative h-full w-full">
        <div ref={containerRef} className="h-full w-full" />
        {pasteNote && (
          <div
            className={`pointer-events-none absolute right-2 top-2 rounded px-2 py-1 text-xs shadow ${pasteNote.error ? 'bg-red-600 text-white' : 'bg-zinc-800/90 text-zinc-100'}`}
            role="status"
          >
            {pasteNote.text}
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { useSettingsStore } from '../stores/settings';
import { api } from '../api/client';
import { onWsMessage, onWsOpen, wsSend } from '../lib/ws';

interface Props {
  ptyId: string;
  projectId: string;
  visible: boolean;
}

const EXITED_NOTE = '\r\n\x1b[90m[터미널이 종료되었습니다]\x1b[0m\r\n';

function sendInput(ptyId: string, data: string): void {
  wsSend({ type: 'pty.input', ptyId, data });
}

const TERMINAL_THEME = {
  background: '#0c0c0e',
  foreground: '#d4d4d8',
  cursor: '#a78bfa',
  cursorAccent: '#0c0c0e',
  selectionBackground: '#7c3aed30',
  selectionForeground: '#f4f4f5',
  black: '#27272a',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#d4d4d8',
  brightBlack: '#52525b',
  brightRed: '#fca5a5',
  brightGreen: '#86efac',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#fafafa',
};

export function Terminal({ ptyId, projectId, visible }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const ptyIdRef = useRef(ptyId);
  ptyIdRef.current = ptyId;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const settings = useSettingsStore((s) => s.terminal);
  // Last size sent to the pty; resize only when it actually changes (each resize makes claude redraw)
  const sentSizeRef = useRef<{ cols: number; rows: number } | null>(null);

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
      theme: TERMINAL_THEME,
      scrollback: settings.scrollback,
      allowProposedApi: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    termRef.current = term;
    fitRef.current = fit;
    sentSizeRef.current = null;
    // Multiple fit attempts to handle layout timing
    let lateFit: ReturnType<typeof setTimeout> | undefined;
    requestAnimationFrame(() => {
      syncSizeRef.current();
      lateFit = setTimeout(() => syncSizeRef.current(), 100);
    });

    // Ctrl+C = copy when text selected, Ctrl+V = paste from clipboard
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const ctrl = e.ctrlKey || e.metaKey;

      // Ctrl+C with selection → copy to clipboard
      if (ctrl && e.key === 'c' && term.hasSelection()) {
        navigator.clipboard.writeText(term.getSelection()).catch(() => {});
        term.clearSelection();
        return false; // prevent sending SIGINT
      }

      // Ctrl+V → paste (image or text)
      if (ctrl && e.key === 'v') {
        navigator.clipboard.read().then(async (items) => {
          for (const item of items) {
            // Check for image first
            const imageType = item.types.find((t) => t.startsWith('image/'));
            if (imageType) {
              const blob = await item.getType(imageType);
              const ext = imageType.split('/')[1] ?? 'png';
              const buffer = await blob.arrayBuffer();
              const base64 = btoa(
                new Uint8Array(buffer).reduce((s, b) => s + String.fromCharCode(b), ''),
              );
              try {
                const result = await api<{ path: string }>(
                  `/api/projects/${projectId}/upload-image`,
                  { method: 'POST', body: JSON.stringify({ data: base64, ext }) },
                );
                // Insert path into terminal input
                sendInput(ptyIdRef.current, result.path + ' ');
                term.write(`\r\n\x1b[90m[image: ${result.path}]\x1b[0m\r\n`);
              } catch { /* ignore upload failure */ }
              return;
            }
            // Fallback: plain text
            if (item.types.includes('text/plain')) {
              const blob = await item.getType('text/plain');
              const text = await blob.text();
              if (text) sendInput(ptyIdRef.current, text);
              return;
            }
          }
        }).catch(() => {
          // Fallback for browsers that don't support clipboard.read()
          navigator.clipboard.readText().then((text) => {
            if (text) sendInput(ptyIdRef.current, text);
          }).catch(() => {});
        });
        return false;
      }

      return true;
    });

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
        term.reset();
        const data = msg['data'];
        if (typeof data === 'string' && data) term.write(data);
        if (msg['alive'] === false) term.write(EXITED_NOTE);
      } else if (msg.type === 'pty.output') {
        const data = msg['data'];
        if (typeof data === 'string') term.write(data);
      }
    });
    const attach = () => { wsSend({ type: 'pty.attach', ptyId: ptyIdRef.current }); };
    const offOpen = onWsOpen(attach);
    attach();

    return () => {
      offMsg();
      offOpen();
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
      style={{ display: visible ? 'block' : 'none' }}
    >
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}

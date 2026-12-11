/**
 * One shared WebSocket for the whole app. Components subscribe to messages and
 * send through it. Reconnects automatically (backing off up to 15s) and tells listeners when it opens
 * so terminals can re-attach.
 */
export type WsMessage = { type: string; [key: string]: unknown };
type Listener = (msg: WsMessage) => void;
type OpenListener = () => void;

const listeners = new Set<Listener>();
const openListeners = new Set<OpenListener>();
const statusListeners = new Set<(open: boolean) => void>();
let socket: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let started = false;
/** Reconnect delay: doubles after each failed attempt up to the cap, back to the base once a socket opens. */
const RETRY_BASE_MS = 1500;
const RETRY_MAX_MS = 15_000;
let retryDelay = RETRY_BASE_MS;

function url(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

function connect(): void {
  const ws = new WebSocket(url());
  socket = ws;
  ws.onopen = () => {
    retryDelay = RETRY_BASE_MS;
    for (const l of statusListeners) l(true);
    for (const l of openListeners) l();
  };
  ws.onmessage = (event) => {
    let msg: WsMessage;
    try { msg = JSON.parse(event.data as string) as WsMessage; } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;
    for (const l of listeners) {
      try { l(msg); } catch (err) { console.error('[ws] listener error', err); }
    }
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    for (const l of statusListeners) l(false);
    if (!started) return;
    retry = setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  };
  ws.onerror = () => ws.close();
}

export function startWs(): void {
  if (started) return;
  started = true;
  connect();
}

export function stopWs(): void {
  started = false;
  if (retry) clearTimeout(retry);
  retry = null;
  retryDelay = RETRY_BASE_MS;
  socket?.close();
}

export function onWsMessage(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Called on every (re)connect. */
export function onWsOpen(l: OpenListener): () => void {
  openListeners.add(l);
  return () => { openListeners.delete(l); };
}

export function onWsStatus(l: (open: boolean) => void): () => void {
  statusListeners.add(l);
  return () => { statusListeners.delete(l); };
}

export function isWsOpen(): boolean {
  return socket?.readyState === WebSocket.OPEN;
}

export function wsSend(msg: Record<string, unknown>): boolean {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(msg));
    return true;
  }
  return false;
}

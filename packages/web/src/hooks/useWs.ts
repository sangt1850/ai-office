import { useEffect, useRef, useCallback } from 'react';

export type WsEvent = {
  type: string;
  // Common fields — present on most events
  payload?: unknown;
  // Orch streaming fields
  threadId?: string;
  text?: string;
  tool?: string;
  input?: unknown;
  at?: string;
  // Task updated fields (flattened)
  [key: string]: unknown;
};

type WsOptions = {
  projectId: string | null;
  onEvent?: (event: WsEvent) => void;
};

export function useWs({ projectId, onEvent }: WsOptions) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const connect = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      if (projectId) {
        ws.send(JSON.stringify({ type: 'subscribe', projectId }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data as string) as WsEvent;
        onEventRef.current?.(data);
      } catch {
        // ignore malformed messages
      }
    };

    ws.onclose = () => {
      wsRef.current = null;
      reconnectTimer.current = setTimeout(() => {
        connect();
      }, 2000);
    };

    ws.onerror = () => {
      ws.close();
    };
  }, [projectId]);

  useEffect(() => {
    connect();

    return () => {
      if (reconnectTimer.current) {
        clearTimeout(reconnectTimer.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [connect]);

  // Re-subscribe when projectId changes
  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      if (projectId) {
        wsRef.current.send(JSON.stringify({ type: 'subscribe', projectId }));
      }
    }
  }, [projectId]);
}

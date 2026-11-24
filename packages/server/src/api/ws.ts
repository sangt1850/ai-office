import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { WsClientMessageSchema } from '@ai-office/shared';
import { eventBus } from '../event-bus.js';

const OPEN = 1;

export function registerWsRoutes(app: FastifyInstance): void {
  const clients = new Set<WebSocket>();

  app.get('/ws', { websocket: true }, (socket: WebSocket) => {
    clients.add(socket);

    socket.on('message', (raw: Buffer) => {
      try {
        const data = JSON.parse(String(raw)) as unknown;
        const parsed = WsClientMessageSchema.safeParse(data);
        if (parsed.success) {
          // Handle subscribe, pty.input, etc. in later phases
        }
      } catch { /* ignore malformed */ }
    });

    socket.on('close', () => {
      clients.delete(socket);
    });
  });

  // Broadcast EventBus events to all WS clients
  eventBus.on('ws:broadcast', (payload) => {
    const msg = JSON.stringify(payload);
    for (const client of clients) {
      if (client.readyState === OPEN) {
        client.send(msg);
      }
    }
  });
}

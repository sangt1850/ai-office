import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { WsClientMessageSchema } from '@ai-office/shared';
import { eventBus } from '../event-bus.js';
import { terminalService } from '../core/terminal-service.js';
import { writeLoginPty, resizeLoginPty } from '../core/account-service.js';
import { opsMetrics } from '../core/ops/metrics.js';

const OPEN = 1;

export function registerWsRoutes(app: FastifyInstance): void {
  const clients = new Set<WebSocket>();
  /** ptyId → sockets that want its output */
  const subscribers = new Map<string, Set<WebSocket>>();
  /**
   * Views waiting for their screen snapshot: output for them is held back and sent after the
   * snapshot, so nothing is lost or drawn twice. Key: socket → ptyId → held messages.
   */
  const awaitingReplay = new Map<WebSocket, Map<string, string[]>>();

  function subscribe(ptyId: string, socket: WebSocket): void {
    let set = subscribers.get(ptyId);
    if (!set) { set = new Set(); subscribers.set(ptyId, set); }
    set.add(socket);
  }

  function send(socket: WebSocket, msg: unknown): void {
    if (socket.readyState === OPEN) socket.send(JSON.stringify(msg));
  }

  app.get('/ws', { websocket: true }, (socket: WebSocket) => {
    clients.add(socket);
    let watchingOps = false;

    socket.on('message', (raw: Buffer) => {
      let data: unknown;
      try { data = JSON.parse(String(raw)); } catch { return; }
      const parsed = WsClientMessageSchema.safeParse(data);
      if (!parsed.success) return;

      const msg = parsed.data;
      switch (msg.type) {
        case 'subscribe':
          break;
        case 'pty.attach': {
          const ptyId = msg.ptyId;
          subscribe(ptyId, socket);
          let held = awaitingReplay.get(socket);
          if (!held) { held = new Map(); awaitingReplay.set(socket, held); }
          const queue: string[] = [];
          held.set(ptyId, queue);
          void terminalService.snapshot(ptyId).then((snap) => {
            // A newer attach for the same terminal replaced this one: let it reply
            if (awaitingReplay.get(socket)?.get(ptyId) !== queue) return;
            awaitingReplay.get(socket)?.delete(ptyId);
            send(socket, { type: 'pty.replay', ptyId, data: snap?.data ?? '', cols: snap?.cols, rows: snap?.rows, alive: snap !== null });
            if (socket.readyState === OPEN) for (const m of queue) socket.send(m);
          });
          break;
        }
        case 'pty.detach':
          subscribers.get(msg.ptyId)?.delete(socket);
          awaitingReplay.get(socket)?.delete(msg.ptyId);
          break;
        case 'pty.input':
          subscribe(msg.ptyId, socket);
          terminalService.write(msg.ptyId, msg.data);
          writeLoginPty(msg.ptyId, msg.data);
          break;
        case 'ops.watch':
          if (msg.on !== watchingOps) { watchingOps = msg.on; opsMetrics.watch(msg.on); }
          break;
        case 'pty.resize':
          terminalService.resize(msg.ptyId, msg.cols, msg.rows);
          resizeLoginPty(msg.ptyId, msg.cols, msg.rows);
          break;
      }
    });

    socket.on('close', () => {
      clients.delete(socket);
      awaitingReplay.delete(socket);
      if (watchingOps) { watchingOps = false; opsMetrics.watch(false); }
      for (const set of subscribers.values()) set.delete(socket);
    });
  });

  eventBus.on('ws:broadcast', (payload) => {
    const msg = JSON.stringify(payload);
    for (const client of clients) {
      if (client.readyState === OPEN) client.send(msg);
    }
    const p = payload as { type?: string; ptyId?: string };
    if (p.type === 'pty.exited' && p.ptyId) subscribers.delete(p.ptyId);
  });

  // Terminal output → only sockets attached to that terminal. Login ptys have no
  // attach step, so fall back to broadcasting when nobody subscribed.
  eventBus.on('ws:pty:output', (payload) => {
    const { ptyId, data } = payload as { ptyId: string; data: string };
    const msg = JSON.stringify({ type: 'pty.output', ptyId, data });
    const set = subscribers.get(ptyId);
    const targets = set && set.size > 0 ? set : clients;
    for (const client of targets) {
      const queue = awaitingReplay.get(client)?.get(ptyId);
      if (queue) queue.push(msg);
      else if (client.readyState === OPEN) client.send(msg);
    }
  });
}

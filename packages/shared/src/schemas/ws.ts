import { z } from 'zod';

export const WsClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('subscribe'), projectId: z.string() }),
  z.object({ type: z.literal('pty.input'), ptyId: z.string(), data: z.string() }),
  z.object({ type: z.literal('pty.resize'), ptyId: z.string(), cols: z.number(), rows: z.number() }),
  /** Start receiving output for a terminal; the server replays recent output first. */
  z.object({ type: z.literal('pty.attach'), ptyId: z.string() }),
  z.object({ type: z.literal('pty.detach'), ptyId: z.string() }),
  /** An ops screen opened/closed: heavier collection (process list) runs only while watched. */
  z.object({ type: z.literal('ops.watch'), on: z.boolean() }),
]);
export type WsClientMessage = z.infer<typeof WsClientMessageSchema>;

export const WsServerMessageSchema = z.object({
  type: z.string(),
  at: z.string().optional(),
}).passthrough();
export type WsServerMessage = z.infer<typeof WsServerMessageSchema>;

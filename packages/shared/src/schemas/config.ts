import { z } from 'zod';

export const ServerConfigSchema = z.object({
  host: z.string().default('127.0.0.1'),
  port: z.number().int().default(4000),
  /** Port of the Vite dev web UI (pnpm dev). Browser origins on loopback are trusted only on this port and `port`. */
  webPort: z.number().int().default(5173),
  token: z.string().min(1),
  /** Built web UI folder to serve. Empty = packages/web/dist next to the server package. */
  webDir: z.string().optional(),
});

export const ClaudeConfigSchema = z.object({
  bin: z.string().default('claude'),
  oneshotModel: z.string().default('haiku'),
  /** Model passed to interactive terminals. Empty = Claude Code's own default. */
  terminalModel: z.string().default(''),
  idleKillMin: z.number().default(10),
  extraArgs: z.array(z.string()).default([]),
});

export const AppConfigSchema = z.object({
  server: ServerConfigSchema,
  claude: ClaudeConfigSchema.default({}),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;
export type ServerConfig = z.infer<typeof ServerConfigSchema>;
export type ClaudeConfig = z.infer<typeof ClaudeConfigSchema>;

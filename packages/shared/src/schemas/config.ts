import { z } from 'zod';

export const ServerConfigSchema = z.object({
  host: z.string().default('127.0.0.1'),
  port: z.number().int().default(4000),
  token: z.string().min(1),
});

export const ClaudeConfigSchema = z.object({
  bin: z.string().default('claude'),
  orchestratorModel: z.string().default('sonnet'),
  unitModel: z.string().default('sonnet'),
  unitEffort: z.enum(['low', 'medium', 'high']).default('medium'),
  oneshotModel: z.string().default('haiku'),
  idleKillMin: z.number().default(10),
  extraArgs: z.array(z.string()).default([]),
});

export const ConcurrencyConfigSchema = z.object({
  global: z.number().int().default(2),
  perUnit: z.number().int().default(1),
});

export const SessionConfigSchema = z.object({
  rotatePct: z.number().default(50),
  rotateIdleMin: z.number().default(30),
});

export const TaskConfigSchema = z.object({
  maxTurns: z.number().int().default(80),
  maxTokens: z.number().int().default(400000),
  autoFixChecks: z.number().int().default(1),
});

export const RecoveryConfigSchema = z.object({
  autoResume: z.boolean().default(true),
});

export const AppConfigSchema = z.object({
  server: ServerConfigSchema,
  claude: ClaudeConfigSchema.default({}),
  concurrency: ConcurrencyConfigSchema.default({}),
  session: SessionConfigSchema.default({}),
  task: TaskConfigSchema.default({}),
  recovery: RecoveryConfigSchema.default({}),
  guard: z.object({
    block: z.array(z.string()).default([
      '^git\\s+push',
      '^git\\s+(reset\\s+--hard|clean\\s+-[a-z]*f|checkout\\s+--\\s+\\.)',
      'rm\\s+-[a-z]*r[a-z]*f?\\s+(/|~|\\.\\.|[A-Za-z]:\\\\)',
      '(kubectl|helm\\s+(install|upgrade)|terraform\\s+apply)',
      'DROP\\s+(DATABASE|TABLE)|TRUNCATE\\s+TABLE',
    ]),
  }).default({}),
  read: z.object({
    deny: z.array(z.string()).default([
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/*.lock',
      '**/.env*',
    ]),
  }).default({}),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;
export type ServerConfig = z.infer<typeof ServerConfigSchema>;
export type ClaudeConfig = z.infer<typeof ClaudeConfigSchema>;

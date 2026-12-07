import { z } from 'zod';

/** Terminal state derived from Claude Code hook events. */
export const TerminalState = z.enum(['starting', 'idle', 'working', 'waiting', 'done', 'ended']);
export type TerminalState = z.infer<typeof TerminalState>;

/** Why a terminal is waiting. */
export const WaitReason = z.enum(['permission', 'input']);
export type WaitReason = z.infer<typeof WaitReason>;

export const TerminalStatusSchema = z.object({
  ptyId: z.string(),
  projectId: z.string(),
  label: z.string(),
  index: z.number(),
  state: TerminalState,
  waitReason: WaitReason.nullable(),
  sessionId: z.string().nullable(),
  lastTool: z.string().nullable(),
  message: z.string().nullable(),
  /** ISO time of the last state change */
  changedAt: z.string(),
  /** true once the user has looked at the terminal after it reached done/waiting */
  seen: z.boolean(),
});
export type TerminalStatus = z.infer<typeof TerminalStatusSchema>;

/** A Claude Code session found in the transcript folder. */
export const SessionSummarySchema = z.object({
  sessionId: z.string(),
  firstPrompt: z.string().nullable(),
  /** Short title: Claude Code's own ai-title/custom-title, else derived from the first prompt */
  title: z.string().nullable().default(null),
  startedAt: z.string().nullable(),
  updatedAt: z.string(),
  sizeBytes: z.number(),
  /** ptyId of an open terminal currently attached to this session */
  openIn: z.string().nullable(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

/** Body sent by the status-report hook script. */
export const HookReportSchema = z.object({
  terminalId: z.string().min(1),
  projectId: z.string().optional(),
  payload: z.record(z.unknown()),
});
export type HookReport = z.infer<typeof HookReportSchema>;

export const HarnessMode = z.enum(['personal', 'team']);
export type HarnessMode = z.infer<typeof HarnessMode>;

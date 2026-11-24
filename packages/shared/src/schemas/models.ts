import { z } from 'zod';

export const UnitKind = z.enum(['git', 'subdir', 'docs', 'role']);
export type UnitKind = z.infer<typeof UnitKind>;

export const AgentRole = z.enum(['planner', 'tester', 'reviewer']);
export type AgentRole = z.infer<typeof AgentRole>;

export const UnitStatus = z.enum(['idle', 'running', 'takeover', 'paused', 'error']);
export type UnitStatus = z.infer<typeof UnitStatus>;

export const TaskStatus = z.enum([
  'queued', 'preparing', 'running', 'waiting',
  'checking', 'review', 'done', 'reverted', 'failed', 'cancelled',
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TaskSource = z.enum(['orch', 'direct']);
export type TaskSource = z.infer<typeof TaskSource>;

export const SessionKind = z.enum(['orch', 'unit', 'oneshot', 'interactive']);
export type SessionKind = z.infer<typeof SessionKind>;

export const SessionState = z.enum(['live', 'idle', 'ended']);
export type SessionState = z.infer<typeof SessionState>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  createdAt: z.string(),
  archivedAt: z.string().nullable(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const UnitSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  path: z.string(),
  kind: UnitKind,
  stack: z.string().nullable(),
  role: AgentRole.nullable().optional(),
  status: UnitStatus,
  createdAt: z.string(),
});
export type Unit = z.infer<typeof UnitSchema>;

export const ThreadSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  focus: z.string(),
  orchSessionId: z.string().nullable(),
  createdAt: z.string(),
  lastAt: z.string(),
});
export type Thread = z.infer<typeof ThreadSchema>;

export const TaskSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  unitId: z.string(),
  sessionId: z.string().nullable(),
  title: z.string(),
  prompt: z.string(),
  source: TaskSource,
  status: TaskStatus,
  waitReason: z.string().nullable(),
  summary: z.string().nullable(),
  tokensIn: z.number(),
  tokensOut: z.number(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type Task = z.infer<typeof TaskSchema>;

export const MessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  role: z.enum(['user', 'orch', 'system']),
  content: z.string(),
  refs: z.unknown().nullable(),
  at: z.string(),
});
export type Message = z.infer<typeof MessageSchema>;

export const DoctorCheckSchema = z.object({
  name: z.string(),
  ok: z.boolean(),
  detail: z.string(),
});
export type DoctorCheck = z.infer<typeof DoctorCheckSchema>;

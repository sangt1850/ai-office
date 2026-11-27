import { z } from 'zod';

export const UnitKind = z.enum(['git', 'subdir', 'docs', 'role']);
export type UnitKind = z.infer<typeof UnitKind>;

export const AgentRole = z.enum(['planner', 'tester', 'reviewer']);
export type AgentRole = z.infer<typeof AgentRole>;

export const UnitStatus = z.enum(['idle', 'running', 'takeover', 'paused', 'error']);
export type UnitStatus = z.infer<typeof UnitStatus>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  accountId: z.string().nullable(),
  harnessMode: z.enum(['personal', 'team']),
  statusHook: z.boolean(),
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

export const MessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  role: z.enum(['user', 'system']),
  content: z.string(),
  refs: z.unknown().nullable(),
  at: z.string(),
});
export type Message = z.infer<typeof MessageSchema>;

export const AccountProvider = z.enum(['claude']);
export type AccountProvider = z.infer<typeof AccountProvider>;

export const AccountAuthType = z.enum(['api_key', 'login']);
export type AccountAuthType = z.infer<typeof AccountAuthType>;

export const AccountSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: AccountProvider,
  authType: AccountAuthType,
  apiKey: z.string(),
  configDir: z.string().nullable(),
  isDefault: z.boolean(),
  createdAt: z.string(),
});
export type Account = z.infer<typeof AccountSchema>;

export const DoctorCheckSchema = z.object({
  name: z.string(),
  ok: z.boolean(),
  detail: z.string(),
});
export type DoctorCheck = z.infer<typeof DoctorCheckSchema>;

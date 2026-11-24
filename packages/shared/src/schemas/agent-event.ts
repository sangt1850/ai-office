import { z } from 'zod';

// Rate limit — PoC 결과: rate_limit_info 단일 객체 (windows 배열 아님)
export const RateLimitInfoSchema = z.object({
  status: z.string(),
  resetsAt: z.number().optional(),
  rateLimitType: z.string().optional(),
  overageStatus: z.string().optional(),
  overageResetsAt: z.number().optional(),
  isUsingOverage: z.boolean().optional(),
});
export type RateLimitInfo = z.infer<typeof RateLimitInfoSchema>;

// 내부 정규화 이벤트 (CLI 원본 → 파서가 변환)
export const AgentEventSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('init'),
    sessionId: z.string(),
    model: z.string(),
    tools: z.array(z.string()).default([]),
    cwd: z.string().optional(),
    permissionMode: z.string().optional(),
    version: z.string().optional(),
  }),
  z.object({ t: z.literal('text_delta'), text: z.string() }),
  z.object({ t: z.literal('text'), text: z.string(), messageId: z.string().optional() }),
  z.object({ t: z.literal('thinking'), text: z.string() }),
  z.object({ t: z.literal('tool_use'), id: z.string(), name: z.string(), input: z.unknown() }),
  z.object({ t: z.literal('tool_result'), id: z.string(), output: z.string(), isError: z.boolean() }),
  z.object({ t: z.literal('permission_request'), requestId: z.string(), tool: z.string(), input: z.unknown() }),
  z.object({ t: z.literal('hook_callback'), requestId: z.string(), hookName: z.string(), hookEvent: z.string() }),
  z.object({
    t: z.literal('usage'),
    input: z.number(),
    output: z.number(),
    cacheRead: z.number(),
    cacheWrite: z.number(),
  }),
  z.object({ t: z.literal('rate_limit'), info: RateLimitInfoSchema }),
  z.object({
    t: z.literal('result'),
    ok: z.boolean(),
    text: z.string(),
    turns: z.number(),
    ms: z.number(),
    costUsd: z.number().optional(),
    sessionId: z.string().optional(),
    stopReason: z.string().optional(),
  }),
  z.object({ t: z.literal('system'), subtype: z.string(), raw: z.unknown() }),
  z.object({ t: z.literal('unknown'), raw: z.unknown() }),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

import { z } from 'zod';
import { DoctorCheckSchema } from './models.js';

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  uptime: z.number(),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const DoctorResponseSchema = z.object({
  ok: z.boolean(),
  checks: z.array(DoctorCheckSchema),
});
export type DoctorResponse = z.infer<typeof DoctorResponseSchema>;

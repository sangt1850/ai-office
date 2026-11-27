import { useEffect, useState } from 'react';
import { api } from '../api/client';

export interface Usage {
  days: number;
  sessions: number;
  agents: Record<string, { count: number; last: string | null }>;
  skills: Record<string, { count: number; last: string | null }>;
  denials7d: number;
  permissionPrompts7d: number;
}

/** Agent/skill usage from transcripts (project only). */
export function useUsage(projectId: string | undefined): Usage | null {
  const [u, setU] = useState<Usage | null>(null);
  useEffect(() => {
    if (!projectId) { setU(null); return; }
    api<Usage>(`/api/projects/${projectId}/usage`).then(setU).catch(() => setU(null));
  }, [projectId]);
  return u;
}

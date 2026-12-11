import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { onWsMessage } from './ws';
import type { AppView } from '../stores/app';

export type NavGroup = 'ops' | 'harness';

export interface GroupTab {
  view: AppView;
  label: string;
  icon: string;
}

/** Sidebar menus that open a tabbed screen. The first tab is the default. */
export const NAV_GROUPS: Record<NavGroup, { label: string; icon: string; tabs: GroupTab[] }> = {
  ops: {
    label: '운영',
    icon: '▦',
    tabs: [
      { view: 'dashboard', label: '대시보드', icon: '▦' },
      { view: 'system', label: '시스템', icon: '◔' },
      { view: 'issues', label: '오류 이슈', icon: '⚠' },
      { view: 'devservers', label: '개발 서버·포트', icon: '▶' },
      { view: 'probes', label: '헬스체크', icon: '♥' },
      { view: 'git', label: 'Git 현황', icon: '⎇' },
    ],
  },
  harness: {
    label: '하네스',
    icon: '◎',
    tabs: [
      { view: 'global', label: '내 하네스', icon: '◎' },
      { view: 'proposals', label: '제안함', icon: '✦' },
      { view: 'health', label: '하네스 점검', icon: '✓' },
      { view: 'skillshare', label: '스킬 공유', icon: '⇄' },
    ],
  },
};

export function groupOf(view: AppView): NavGroup | null {
  for (const g of Object.keys(NAV_GROUPS) as NavGroup[]) {
    if (NAV_GROUPS[g].tabs.some((t) => t.view === view)) return g;
  }
  return null;
}

/** Badge counts shown on the sidebar menus and their tabs. */
export function useNavCounts(): { proposals: Record<string, number>; issues: Record<string, { open: number; new24h: number; regressed: number }>; badge: Partial<Record<AppView, number>> } {
  const [proposals, setProposals] = useState<Record<string, number>>({});
  const [issues, setIssues] = useState<Record<string, { open: number; new24h: number; regressed: number }>>({});
  useEffect(() => {
    const load = () => api<Record<string, number>>('/api/ratchet/summary').then(setProposals).catch(() => {});
    load();
    return onWsMessage((m) => { if (m.type === 'ratchet.changed') load(); });
  }, []);
  useEffect(() => {
    const load = () => api<{ byProject: Record<string, { open: number; new24h: number; regressed: number }> }>('/api/ops/issues/summary').then((r) => setIssues(r.byProject)).catch(() => {});
    load();
    return onWsMessage((m) => { if (m.type === 'ops.issues' || m.type.startsWith('project.')) load(); });
  }, []);
  const badge: Partial<Record<AppView, number>> = {
    proposals: Object.values(proposals).reduce((a, b) => a + b, 0),
    issues: Object.values(issues).reduce((a, b) => a + b.open, 0),
  };
  return { proposals, issues, badge };
}

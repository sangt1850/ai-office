import { useState, useCallback } from 'react';
import { useAppStore } from '../stores/app';
import { Sidebar } from './Sidebar';
import { Notifier } from './Notifier';
import { ProjectView } from './ProjectView';
import { ProjectSetup } from './ProjectSetup';
import { SettingsView } from './SettingsView';
import { GlobalView } from './GlobalView';
import { ProposalsView } from './ProposalsView';
import { HealthView } from './HealthView';
import { DashboardView } from './ops/DashboardView';
import { SystemView } from './ops/SystemView';
import { DevServersView } from './ops/DevServersView';
import { ProbesView } from './ops/ProbesView';
import { GitView } from './ops/GitView';
import { IssuesView } from './ops/IssuesView';
import type { DoctorCheck } from '@ai-office/shared';
import { Banner } from './Banner';
import { useAuthStore } from '../lib/auth';
import { api } from '../api/client';
import { NAV_GROUPS, groupOf, useNavCounts, type NavGroup } from '../lib/nav';
import type { AppView } from '../stores/app';

interface Props {
  doctor: { ok: boolean; checks: DoctorCheck[] } | null;
}

export function AppShell({ doctor }: Props) {
  const { currentProjectId, currentView, setProject, openHarness } = useAppStore();
  const [showProjectSetup, setShowProjectSetup] = useState(false);

  const handleAddProject = useCallback(() => {
    setShowProjectSetup(true);
  }, []);

  const handleProjectCreated = useCallback((projectId: string) => {
    setProject(projectId);
    setShowProjectSetup(false);
  }, [setProject]);

  if (showProjectSetup) {
    return (
      <ProjectSetup
        onCreated={(project, opts) => { handleProjectCreated(project.id); if (opts?.bootstrap) openHarness('bootstrap'); }}
        onCancel={() => setShowProjectSetup(false)}
      />
    );
  }

  return (
    <div className="flex h-screen bg-zinc-950 overflow-hidden">
      <Sidebar doctor={doctor} onAddProject={handleAddProject} />

      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <RemoteBanner />
        {currentView === 'settings' ? (
          <SettingsView />
        ) : groupOf(currentView) ? (
          <GroupScreen group={groupOf(currentView)!} view={currentView} />
        ) : currentProjectId ? (
          <ProjectView projectId={currentProjectId} />
        ) : (
          <WelcomeScreen onAddProject={handleAddProject} />
        )}
      </main>
      <Notifier />
    </div>
  );
}

/** Shown when this browser is not on the server PC: who is logged in, and an http warning. */
function RemoteBanner() {
  const status = useAuthStore((s) => s.status);
  const load = useAuthStore((s) => s.load);
  if (!status || status.local) return null;
  const insecure = !status.https && window.location.protocol === 'http:';
  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } finally { await load(); }
  }
  return (
    <Banner tone={insecure ? 'warn' : 'info'} testId="remote-banner"
      action={status.username ? <button onClick={() => void logout()} className="text-[12px] underline shrink-0">로그아웃</button> : undefined}>
      원격 접속 중 ({status.ip}{status.username ? ` · ${status.username}` : ''}).
      {insecure && ' 암호화되지 않은 http 연결입니다. 집 밖에서는 Tailscale이나 HTTPS 리버스 프록시로 접속하세요.'}
    </Banner>
  );
}

const GROUP_SCREENS: Partial<Record<AppView, () => React.JSX.Element>> = {
  dashboard: DashboardView,
  system: SystemView,
  issues: IssuesView,
  devservers: DevServersView,
  probes: ProbesView,
  git: GitView,
  global: GlobalView,
  proposals: ProposalsView,
  health: HealthView,
};

/** A sidebar menu (운영, 하네스): a tab bar over the selected screen. */
function GroupScreen({ group, view }: { group: NavGroup; view: AppView }) {
  const setCurrentView = useAppStore((s) => s.setCurrentView);
  const { badge } = useNavCounts();
  const def = NAV_GROUPS[group];
  const Screen = GROUP_SCREENS[view];
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-zinc-900">
      <div role="tablist" aria-label={`${def.label} 메뉴`} className="flex items-end h-10 px-4 bg-zinc-800 border-b border-zinc-700 shrink-0 gap-1 overflow-x-auto">
        {def.tabs.map((t) => {
          const count = badge[t.view] ?? 0;
          return (
            <button
              key={t.view}
              role="tab"
              aria-selected={t.view === view}
              onClick={() => setCurrentView(t.view)}
              data-testid={`tab-${t.view}`}
              className={`flex items-center gap-1.5 px-3 h-full text-[14px] font-medium border-b-2 whitespace-nowrap ${t.view === view ? 'text-zinc-100 border-blue-500' : 'text-zinc-400 hover:text-zinc-200 border-transparent'}`}
            >
              <span aria-hidden="true" className="text-[13px]">{t.icon}</span>
              {t.label}
              {count > 0 && <span className="text-[11px] bg-blue-900 text-blue-100 rounded-full px-1.5" data-testid={`nav-badge-${t.view}`}>{count}</span>}
            </button>
          );
        })}
      </div>
      <div className="flex-1 min-h-0 flex flex-col">{Screen && <Screen />}</div>
    </div>
  );
}

function WelcomeScreen({ onAddProject }: { onAddProject: () => void }) {
  return (
    <div className="flex-1 h-full flex flex-col items-center justify-center gap-4 bg-zinc-900">
      <div className="w-12 h-12 rounded-xl bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[16px] font-bold">
        AO
      </div>
      <div className="text-center space-y-2">
        <h1 className="text-[16px] font-semibold text-zinc-100">AI Office에 오신 것을 환영합니다</h1>
        <p className="text-[14px] text-zinc-400">프로젝트를 선택하거나 새로 만드세요</p>
      </div>
      <button
        onClick={onAddProject}
        className="mt-2 px-4 py-2 rounded-lg bg-zinc-700 hover:bg-zinc-600 text-zinc-100 text-[14px] font-medium transition-colors"
      >
        + 프로젝트 추가
      </button>
    </div>
  );
}

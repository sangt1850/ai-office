import { useState, useCallback, useEffect } from 'react';
import { useAppStore } from '../stores/app';
import { Sidebar } from './Sidebar';
import { Notifier } from './Notifier';
import { ProjectView } from './ProjectView';
import { ProjectSetup } from './ProjectSetup';
import { SettingsView } from './SettingsView';
import { OfficeView } from './office/OfficeView';
import { GlobalView } from './GlobalView';
import { ProposalsView } from './ProposalsView';
import { HealthView } from './HealthView';
import { SkillTransfer } from './SkillTransfer';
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
import { useLayout } from '../lib/layout';

interface Props {
  doctor: { ok: boolean; checks: DoctorCheck[] } | null;
}

export function AppShell({ doctor }: Props) {
  const { currentProjectId, currentView, setProject, openHarness, drawerOpen, setDrawerOpen } = useAppStore();
  const [showProjectSetup, setShowProjectSetup] = useState(false);
  const layout = useLayout();
  const phone = layout === 'phone';

  // Navigating closes the phone drawer; leaving the phone layout resets it.
  useEffect(() => { setDrawerOpen(false); }, [currentView, currentProjectId, phone, setDrawerOpen]);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen, setDrawerOpen]);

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
    <div className="flex h-[100dvh] bg-zinc-950 overflow-hidden">
      <Sidebar doctor={doctor} onAddProject={handleAddProject} layout={layout} />
      {phone && drawerOpen && <div className="fixed inset-0 z-30 bg-black/55" onClick={() => setDrawerOpen(false)} aria-hidden="true" />}

      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {phone && <PhoneTopBar doctor={doctor} />}
        <RemoteBanner />
        {currentView === 'settings' ? (
          <SettingsView />
        ) : currentView === 'office' ? (
          <OfficeView />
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

function screenTitle(view: AppView): string {
  if (view === 'settings') return '설정';
  if (view === 'office') return '오피스';
  const g = groupOf(view);
  return g ? NAV_GROUPS[g].label : '프로젝트';
}

/** Phone layout: menu button (opens the sidebar drawer), current screen, environment state. */
function PhoneTopBar({ doctor }: { doctor: Props['doctor'] }) {
  const currentView = useAppStore((s) => s.currentView);
  const projectId = useAppStore((s) => s.currentProjectId);
  const setDrawerOpen = useAppStore((s) => s.setDrawerOpen);
  const [projectName, setProjectName] = useState<string | null>(null);
  useEffect(() => {
    setProjectName(null);
    if (!projectId) return;
    api<{ name: string }>(`/api/projects/${projectId}`).then((p) => setProjectName(p.name)).catch(() => {});
  }, [projectId]);
  const title = currentView === 'project' && projectName ? projectName : screenTitle(currentView);
  return (
    <header className="flex items-center gap-1 h-14 px-2 shrink-0 bg-zinc-950 border-b border-zinc-800" data-testid="phone-topbar">
      <button onClick={() => setDrawerOpen(true)} className="btn btn-icon w-11 h-11 text-[20px] text-zinc-200 hover:bg-zinc-800" aria-label="메뉴 열기">☰</button>
      <span className="flex-1 min-w-0 truncate text-[17px] font-semibold text-zinc-100">{title}</span>
      {doctor && (
        <span className={`badge rounded-full mr-2 ${doctor.ok ? 'bg-emerald-950 text-emerald-300' : 'bg-red-950 text-red-200'}`}>
          {doctor.ok ? '환경 정상' : '점검 필요'}
        </span>
      )}
    </header>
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
      action={status.username ? <button onClick={() => void logout()} className="text-[13px] underline shrink-0">로그아웃</button> : undefined}>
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
  skillshare: SkillShareView,
};

function SkillShareView() {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-6 py-5 space-y-4">
      <h1 className="text-[22px] leading-6 font-semibold text-zinc-100">스킬 공유</h1>
      <SkillTransfer />
    </div>
  );
}

/** A sidebar menu (운영, 하네스): a tab bar over the selected screen. */
function GroupScreen({ group, view }: { group: NavGroup; view: AppView }) {
  const setCurrentView = useAppStore((s) => s.setCurrentView);
  const { badge } = useNavCounts();
  const def = NAV_GROUPS[group];
  const Screen = GROUP_SCREENS[view];
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-zinc-900">
      <div role="tablist" aria-label={`${def.label} 메뉴`} className="screen-bar">
        {def.tabs.map((t) => {
          const count = badge[t.view] ?? 0;
          return (
            <button
              key={t.view}
              role="tab"
              aria-selected={t.view === view}
              onClick={() => setCurrentView(t.view)}
              data-testid={`tab-${t.view}`}
              className="bar-tab"
            >
              <span aria-hidden="true" className="text-[14px] w-4 text-center opacity-80">{t.icon}</span>
              {t.label}
              {count > 0 && <span className="count bg-blue-900 text-blue-100" data-testid={`nav-badge-${t.view}`}>{count}</span>}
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
    <div className="flex-1 h-full flex flex-col items-center justify-center gap-5 bg-zinc-900 px-4 md:px-6">
      <div className="w-12 h-12 rounded-xl bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[17px] font-bold">
        AO
      </div>
      <div className="text-center space-y-1.5">
        <h1 className="text-[22px] font-semibold text-zinc-100">AI Office에 오신 것을 환영합니다</h1>
        <p className="text-[15px] text-zinc-400">프로젝트를 선택하거나 새로 만드세요</p>
      </div>
      <button
        onClick={onAddProject}
        className="btn bg-zinc-700 hover:bg-zinc-600 text-zinc-100"
      >
        + 프로젝트 추가
      </button>
    </div>
  );
}

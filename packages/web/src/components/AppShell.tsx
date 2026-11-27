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
        ) : currentView === 'global' ? (
          <GlobalView />
        ) : currentView === 'proposals' ? (
          <ProposalsView />
        ) : currentView === 'health' ? (
          <HealthView />
        ) : currentView === 'dashboard' ? (
          <DashboardView />
        ) : currentView === 'system' ? (
          <SystemView />
        ) : currentView === 'devservers' ? (
          <DevServersView />
        ) : currentView === 'probes' ? (
          <ProbesView />
        ) : currentView === 'git' ? (
          <GitView />
        ) : currentView === 'issues' ? (
          <IssuesView />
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

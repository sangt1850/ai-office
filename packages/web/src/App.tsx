import { useState, useEffect } from 'react';
import { AppShell } from './components/AppShell';
import { ProjectSetup } from './components/ProjectSetup';
import { useAppStore } from './stores/app';
import { api } from './api/client';
import type { DoctorCheck, Project } from '@ai-office/shared';
import { useAuthStore } from './lib/auth';
import { LoginScreen } from './components/LoginScreen';
import { startWs } from './lib/ws';

export function App() {
  const status = useAuthStore((s) => s.status);
  const authError = useAuthStore((s) => s.error);
  const load = useAuthStore((s) => s.load);

  useEffect(() => { void load(); }, [load]);

  if (authError && !status) return <ErrorScreen message={authError} />;
  if (!status) return <Loading />;
  if (!status.authenticated) return <LoginScreen />;
  return <MainApp />;
}

function Loading() {
  return (
    <div className="flex items-center justify-center h-screen bg-zinc-900">
      <div className="text-[13px] text-zinc-400">불러오는 중…</div>
    </div>
  );
}

function ErrorScreen({ message }: { message: string }) {
  return (
    <div className="flex items-center justify-center h-screen bg-zinc-900">
      <div className="text-center">
        <div className="w-12 h-12 rounded-xl bg-zinc-900 text-white flex items-center justify-center text-[16px] font-bold mx-auto mb-4 border border-zinc-700">
          AO
        </div>
        <h1 className="text-[18px] font-semibold mb-2 text-zinc-100">AI Office</h1>
        <p className="text-[14px] text-zinc-400">{message}</p>
        <button
          onClick={() => window.location.reload()}
          className="mt-4 px-4 py-2 rounded-md border border-zinc-700 text-[13px] text-zinc-300 hover:bg-zinc-800 transition-colors"
        >
          다시 시도
        </button>
      </div>
    </div>
  );
}

function MainApp() {
  const { currentProjectId, setProject } = useAppStore();
  void currentProjectId;
  const [doctor, setDoctor] = useState<{ ok: boolean; checks: DoctorCheck[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasProjects, setHasProjects] = useState<boolean | null>(null);

  useEffect(() => {
    startWs();
    // Check server health
    api<{ ok: boolean; checks: DoctorCheck[] }>('/api/doctor')
      .then(setDoctor)
      .catch(() => setError('서버에 연결할 수 없습니다'));

    // Check if projects exist
    api<Project[]>('/api/projects')
      .then((projects) => {
        setHasProjects(projects.length > 0);
        // Read the live store: StrictMode runs this effect twice and the user may already have navigated.
        const st = useAppStore.getState();
        if (projects.length > 0 && !st.currentProjectId) {
          const first = projects[0];
          if (first) useAppStore.setState({ currentProjectId: first.id });
        }
      })
      .catch(() => setHasProjects(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorScreen message={error} />;

  if (hasProjects === null) return <Loading />;

  if (!hasProjects && !currentProjectId) {
    return (
      <ProjectSetup
        onCreated={(project: Project, opts) => {
          setProject(project.id);
          setHasProjects(true);
          if (opts?.bootstrap) useAppStore.getState().openHarness('bootstrap');
        }}
      />
    );
  }

  return <AppShell doctor={doctor} />;
}

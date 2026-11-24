import { useState, useCallback } from 'react';
import { useAppStore } from '../stores/app';
import { useWs, type WsEvent } from '../hooks/useWs';
import { Sidebar } from './Sidebar';
import { ProjectView } from './ProjectView';
import { ProjectSetup } from './ProjectSetup';
import type { DoctorCheck, Task } from '@ai-office/shared';

interface Props {
  doctor: { ok: boolean; checks: DoctorCheck[] } | null;
}

export function AppShell({ doctor }: Props) {
  const { currentProjectId, setProject } = useAppStore();
  const [lastWsEvent, setLastWsEvent] = useState<WsEvent | null>(null);
  const [showProjectSetup, setShowProjectSetup] = useState(false);

  // WebSocket — forward all events to ProjectView via state
  useWs({
    projectId: currentProjectId,
    onEvent: (event) => {
      setLastWsEvent({ ...event, _seq: Date.now() } as WsEvent & { _seq: number });
      if (event.type === 'task.updated') {
        void (event.payload as Task | undefined);
      }
    },
  });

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
        onCreated={(project) => handleProjectCreated(project.id)}
      />
    );
  }

  return (
    <div className="flex h-screen bg-zinc-950 overflow-hidden">
      <Sidebar doctor={doctor} onAddProject={handleAddProject} />

      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {currentProjectId ? (
          <ProjectView
            projectId={currentProjectId}
            wsEvent={lastWsEvent}
          />
        ) : (
          <WelcomeScreen onAddProject={handleAddProject} />
        )}
      </main>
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

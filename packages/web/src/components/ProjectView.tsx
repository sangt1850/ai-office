import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAppStore, type ProjectTab } from '../stores/app';
import { onWsMessage } from '../lib/ws';
import { TerminalPanel } from './TerminalPanel';
import { StatusHookBanner } from './StatusHookBanner';
import { HarnessView } from './harness/HarnessView';
import { RunsView } from './RunsView';
import { DevServersView } from './ops/DevServersView';
import { GitPanel } from './git/GitPanel';
import type { Project } from '@ai-office/shared';

interface Props {
  projectId: string;
}

/** Tabs available in this build. Later phases add harness / runs. */
export const PROJECT_TABS: { id: ProjectTab; label: string }[] = [
  { id: 'terminal', label: '터미널' },
  { id: 'harness', label: '하네스' },
  { id: 'runs', label: '실행기록' },
  { id: 'servers', label: '서버' },
  { id: 'git', label: 'Git' },
];

export function ProjectView({ projectId }: Props) {
  const { activeTab, setActiveTab } = useAppStore();
  const [project, setProject] = useState<Project | null>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(() => {
    api<Project>(`/api/projects/${projectId}`)
      .then((p) => { setProject(p); setMissing(false); })
      .catch(() => setMissing(true));
  }, [projectId]);

  useEffect(() => {
    load();
    return onWsMessage((msg) => {
      if (msg.type === 'project.updated' && (msg['project'] as Project | undefined)?.id === projectId) load();
    });
  }, [projectId, load]);

  const tab = PROJECT_TABS.some((t) => t.id === activeTab) ? activeTab : 'terminal';

  if (missing) {
    return <div className="flex-1 flex items-center justify-center bg-zinc-900 text-[14px] text-zinc-500">프로젝트를 찾을 수 없습니다</div>;
  }

  return (
    <div className="flex-1 flex flex-col h-full bg-zinc-900 overflow-hidden">
      <header className="flex items-center gap-3 px-5 h-12 border-b border-zinc-800 shrink-0">
        <h1 className="text-[16px] font-semibold text-zinc-100 leading-none truncate">{project?.name ?? '...'}</h1>
        {project?.rootPath && <span className="text-[12px] text-zinc-500 font-mono truncate hidden sm:block">{project.rootPath}</span>}
      </header>

      <div role="tablist" className="flex items-end h-10 px-4 bg-zinc-800 border-b border-zinc-700 shrink-0 gap-1">
        {PROJECT_TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={t.id === tab}
            onClick={() => setActiveTab(t.id)}
            className={`px-3 h-full text-[14px] font-medium border-b-2 ${t.id === tab ? 'text-zinc-100 border-blue-500' : 'text-zinc-400 hover:text-zinc-200 border-transparent'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {project && !project.statusHook && <StatusHookBanner project={project} onChanged={load} />}

      <div className="flex-1 overflow-hidden">
        {/* Keep terminals mounted while other tabs are open */}
        <div className="h-full" style={{ display: tab === 'terminal' ? 'block' : 'none' }}>
          <TerminalPanel key={projectId} projectId={projectId} />
        </div>
        {tab === 'harness' && project && <div className="h-full"><HarnessView key={projectId} project={project} /></div>}
        {tab === 'runs' && <div className="h-full"><RunsView key={projectId} projectId={projectId} /></div>}
        {tab === 'servers' && <div className="h-full"><DevServersView key={projectId} projectId={projectId} /></div>}
        {tab === 'git' && <div className="h-full"><GitPanel key={projectId} projectId={projectId} /></div>}
      </div>
    </div>
  );
}

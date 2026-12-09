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
import { ProjectBranch } from './git/ProjectBranch';
import { DocsPanel } from './docs/DocsPanel';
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
  { id: 'docs', label: '문서' },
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
    return <div className="flex-1 flex items-center justify-center bg-zinc-900 text-[15px] text-zinc-400">프로젝트를 찾을 수 없습니다</div>;
  }

  return (
    <div className="flex-1 flex flex-col h-full bg-zinc-900 overflow-hidden">
      <header className="screen-bar md:pl-6 gap-0">
        <h1 className="hidden md:block self-center text-[17px] font-semibold text-zinc-100 leading-none truncate max-w-[240px] mr-4 shrink-0" title={project?.rootPath}>{project?.name ?? '...'}</h1>
        <div role="tablist" aria-label="프로젝트 메뉴" className="flex items-stretch gap-1">
          {PROJECT_TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={t.id === tab}
              onClick={() => setActiveTab(t.id)}
              className="bar-tab"
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="sticky right-0 ml-auto pl-3 pr-1 md:pl-4 md:pr-2 flex items-center gap-1 shrink-0 lg:shrink lg:min-w-0 bg-zinc-900 shadow-[-12px_0_12px_-6px_rgba(9,9,11,0.9)] md:shadow-none">
          {project?.rootPath && <span className="text-[13px] text-zinc-400 font-mono truncate min-w-0 hidden lg:block" title={project.rootPath}>{project.rootPath}</span>}
          <ProjectBranch key={projectId} projectId={projectId} />
        </div>
      </header>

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
        {tab === 'docs' && <div className="h-full"><DocsPanel key={projectId} projectId={projectId} /></div>}
      </div>
    </div>
  );
}

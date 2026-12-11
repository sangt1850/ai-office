import { useCallback, useEffect, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { useAppStore, type HarnessSection } from '../../stores/app';
import { harnessApi, apiError, type FileList, type Target } from '../../lib/harness';
import { onWsMessage } from '../../lib/ws';
import { Overview } from './Overview';
import { MemoryEditor } from './MemoryEditor';
import { SkillsView } from './SkillsView';
import { SettingsPerm } from './SettingsPerm';
import { HistoryView } from './HistoryView';
import { HooksView } from './HooksView';
import { BootstrapView } from './BootstrapView';

export const HARNESS_MENU: Array<{ id: HarnessSection; label: string }> = [
  { id: 'overview', label: '지도' },
  { id: 'memory', label: 'CLAUDE.md' },
  { id: 'skills', label: '스킬' },
  { id: 'settings', label: '설정·권한' },
  { id: 'hooks', label: '훅' },
  { id: 'history', label: '변경 이력' },
];

/** Reload the file list whenever any harness file changes. */
export function useHarnessFiles(target: Target) {
  const [files, setFiles] = useState<FileList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = `${target.projectId ?? ''}|${target.accountId ?? ''}`;
  const reload = useCallback(() => {
    harnessApi.files(target).then((f) => { setFiles(f); setError(null); }).catch((e) => setError(apiError(e).message));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    reload();
    return onWsMessage((m) => { if (m.type === 'harness.changed') reload(); });
  }, [reload]);
  return { files, error, reload };
}

export function HarnessView({ project }: { project: Project }) {
  const section = useAppStore((s) => s.harnessSection);
  const openHarness = useAppStore((s) => s.openHarness);
  const target: Target = { projectId: project.id };
  const { files, error, reload } = useHarnessFiles(target);

  const warnCount = (k: HarnessSection) => {
    if (!files) return 0;
    const kinds: Record<string, string[]> = { memory: ['memory'], skills: ['skill', 'command'], settings: ['settings', 'mcp'] };
    const ks = kinds[k];
    if (!ks) return 0;
    return files.project.filter((f) => ks.includes(f.kind)).reduce((n, f) => n + f.issues.length, 0);
  };

  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0">
      <nav aria-label="하네스 메뉴" className="w-full lg:w-[200px] shrink-0 border-b lg:border-b-0 lg:border-r border-zinc-800 bg-zinc-950/60 p-2 flex lg:flex-col gap-0.5 overflow-x-auto no-scrollbar lg:overflow-x-hidden lg:overflow-y-auto">
        {HARNESS_MENU.map((m) => {
          const n = warnCount(m.id);
          return (
            <button key={m.id} onClick={() => openHarness(m.id)} aria-current={section === m.id ? 'page' : undefined}
              data-testid={`harness-nav-${m.id}`}
              className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-3 py-2 min-h-9 rounded-md text-left text-[15px] ${section === m.id ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-300 hover:bg-zinc-900'}`}>
              <span className="flex-1">{m.label}</span>
              {n > 0 && <span className="text-[12px] text-amber-300">⚠ {n}</span>}
            </button>
          );
        })}
      </nav>
      <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
        {error && <div role="alert" className="mx-4 md:mx-6 my-5 px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>}
        {!files && !error && <div className="px-4 md:px-6 py-5 text-[14px] text-zinc-400">불러오는 중…</div>}
        {files && (
          <>
            {section === 'overview' && <Overview project={project} files={files} />}
            {section === 'memory' && <MemoryEditor target={target} layer="project" files={files} reload={reload} />}
            {section === 'skills' && <SkillsView target={target} layer="project" files={files} reload={reload} />}
            {section === 'settings' && <SettingsPerm target={target} layer="project" files={files} reload={reload} />}
            {section === 'hooks' && <HooksView project={project} files={files} reload={reload} />}
            {section === 'history' && <HistoryView target={target} files={files} />}
            {section === 'bootstrap' && <BootstrapView project={project} files={files} reload={reload} />}
          </>
        )}
      </div>
    </div>
  );
}

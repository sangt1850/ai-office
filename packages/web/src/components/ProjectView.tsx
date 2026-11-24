import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import { useAppStore, type ProjectTab } from '../stores/app';
import { Console } from './Console';
import { TaskDetail } from './TaskDetail';
import type { Project, Thread, Unit } from '@ai-office/shared';
import type { WsEvent } from '../hooks/useWs';

interface Props {
  projectId: string;
  wsEvent: WsEvent | null;
}

function roleIcon(role?: string | null): string {
  if (role === 'planner') return '📋';
  if (role === 'tester') return '🧪';
  if (role === 'reviewer') return '🔍';
  return '🤖';
}

const TABS: { id: ProjectTab; label: string }[] = [
  { id: 'chat',   label: '대화' },
  { id: 'todo',   label: '할일' },
  { id: 'runs',   label: '실행기록' },
];

export function ProjectView({ projectId, wsEvent }: Props) {
  const { activeTab, setActiveTab, selectedTaskId, currentThreadId, setThread } = useAppStore();

  const [project, setProject] = useState<Project | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [creatingThread, setCreatingThread] = useState(false);
  const [showThreadMenu, setShowThreadMenu] = useState(false);
  const [threadAction, setThreadAction] = useState<{ id: string; action: 'rename' | 'delete' } | null>(null);
  const [renameValue, setRenameValue] = useState('');

  useEffect(() => {
    api<Project>(`/api/projects/${projectId}`).then(setProject).catch(() => {});
    api<Thread[]>(`/api/projects/${projectId}/threads`).then(async (ts) => {
      setThreads(ts);
      if (ts.length > 0 && !currentThreadId) {
        setThread(ts[0]!.id);
      } else if (ts.length === 0) {
        // Auto-create first thread
        try {
          const t = await api<Thread>(`/api/projects/${projectId}/threads`, {
            method: 'POST',
            body: JSON.stringify({ title: '대화 1', focus: 'all' }),
          });
          setThreads([t]);
          setThread(t.id);
        } catch { /* ignore */ }
      }
    }).catch(() => {});
    api<Unit[]>(`/api/projects/${projectId}/units`).then(setUnits).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const createThread = useCallback(async () => {
    if (creatingThread) return;
    setCreatingThread(true);
    try {
      const thread = await api<Thread>(`/api/projects/${projectId}/threads`, {
        method: 'POST',
        body: JSON.stringify({ title: `대화 ${threads.length + 1}`, focus: 'all' }),
      });
      setThreads((prev) => [thread, ...prev]);
      setThread(thread.id);
    } catch {
      // ignore
    } finally {
      setCreatingThread(false);
    }
  }, [projectId, threads.length, creatingThread, setThread]);

  async function deleteThread(threadId: string) {
    try {
      await api(`/api/threads/${threadId}`, { method: 'DELETE' });
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (currentThreadId === threadId) setThread(null);
    } catch { /* ignore */ }
    setThreadAction(null);
    setShowThreadMenu(false);
  }

  async function renameThread(threadId: string, title: string) {
    if (!title.trim()) { setThreadAction(null); return; }
    try {
      const updated = await api<Thread>(`/api/threads/${threadId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: title.trim() }),
      });
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
    } catch { /* ignore */ }
    setThreadAction(null);
  }

  const currentThread = threads.find((t) => t.id === currentThreadId);

  // If task detail is open in chat tab
  if (activeTab === 'chat' && selectedTaskId) {
    return (
      <div className="flex-1 flex flex-col h-full bg-zinc-900 overflow-hidden">
        <ProjectHeader project={project} />
        <TabBar activeTab={activeTab} onTab={setActiveTab} />
        <div className="flex-1 overflow-hidden">
          <TaskDetail taskId={selectedTaskId} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col h-full bg-zinc-900 overflow-hidden">
      <ProjectHeader project={project} />
      <TabBar activeTab={activeTab} onTab={setActiveTab} />

      {/* Chat tab sub-header */}
      {activeTab === 'chat' && (
        <div className="flex items-center gap-2 px-4 h-10 border-b border-zinc-800 shrink-0 bg-zinc-900">
          {/* Thread dropdown */}
          <div className="relative">
            <button
              onClick={() => setShowThreadMenu((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 transition-colors text-[13px] text-zinc-300 font-medium max-w-[180px]"
            >
              <span className="truncate">{currentThread?.title ?? '대화 선택'}</span>
              <span className="text-zinc-500 shrink-0">▾</span>
            </button>

            {showThreadMenu && (
              <>
                <div
                  className="fixed inset-0 z-[15]"
                  onClick={() => setShowThreadMenu(false)}
                />
                <div className="absolute top-full left-0 mt-1 bg-zinc-800 border border-zinc-700 rounded-lg shadow-2xl z-20 overflow-hidden py-1 min-w-[180px]">
                  {threads.length === 0 ? (
                    <div className="px-3 py-3 text-[13px] text-zinc-500 text-center">
                      대화 없음
                    </div>
                  ) : (
                    threads.map((t) => {
                      // Rename inline
                      if (threadAction?.id === t.id && threadAction.action === 'rename') {
                        return (
                          <form
                            key={t.id}
                            onSubmit={(e) => { e.preventDefault(); renameThread(t.id, renameValue); }}
                            className="px-2 py-1"
                          >
                            <input
                              autoFocus
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onBlur={() => renameThread(t.id, renameValue)}
                              onKeyDown={(e) => { if (e.key === 'Escape') setThreadAction(null); }}
                              className="w-full px-2 py-1 rounded text-[13px] bg-zinc-900 border border-zinc-600 text-zinc-100 outline-none"
                            />
                          </form>
                        );
                      }
                      // Delete confirm
                      if (threadAction?.id === t.id && threadAction.action === 'delete') {
                        return (
                          <div key={t.id} className="px-3 py-2 space-y-1.5">
                            <div className="text-[13px] text-red-400">"{t.title}" 삭제?</div>
                            <div className="flex gap-1.5">
                              <button onClick={() => deleteThread(t.id)} className="px-3 py-1.5 rounded-md bg-red-600 text-white text-[13px] hover:bg-red-500">삭제</button>
                              <button onClick={() => setThreadAction(null)} className="px-3 py-1.5 rounded-md bg-zinc-700 text-zinc-300 text-[13px] hover:bg-zinc-600">취소</button>
                            </div>
                          </div>
                        );
                      }
                      return (
                        <div key={t.id} className="flex items-center group">
                          <button
                            onClick={() => { setThread(t.id); setShowThreadMenu(false); }}
                            className={`flex-1 text-left px-3 py-2 text-[13px] transition-colors leading-snug truncate
                              ${currentThreadId === t.id
                                ? 'text-zinc-100 font-medium bg-zinc-700'
                                : 'text-zinc-300 hover:bg-zinc-700'}`}
                          >
                            {t.title}
                          </button>
                          <div className="flex items-center pr-1 opacity-0 group-hover:opacity-100 shrink-0">
                            <button
                              onClick={(e) => { e.stopPropagation(); setRenameValue(t.title); setThreadAction({ id: t.id, action: 'rename' }); }}
                              className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-700 text-[14px] transition-colors"
                              title="이름 변경"
                            >✎</button>
                            <button
                              onClick={(e) => { e.stopPropagation(); setThreadAction({ id: t.id, action: 'delete' }); }}
                              className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-500 hover:text-red-400 hover:bg-zinc-700 text-[14px] transition-colors"
                              title="삭제"
                            >✕</button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>

          <button
            onClick={createThread}
            disabled={creatingThread}
            className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 transition-colors text-[13px] text-zinc-400 hover:text-zinc-200 disabled:opacity-40 shrink-0"
            title="새 대화"
          >
            + 새 대화
          </button>

          {/* Units info */}
          {units.length > 0 && (
            <div className="ml-auto flex items-center gap-2">
              <span className="text-[13px] text-zinc-600">에이전트</span>
              {units.slice(0, 5).map((u) => (
                <span key={u.id} className="text-[13px] text-zinc-500 font-mono flex items-center gap-0.5">
                  {u.kind === 'role' && <span className="text-[12px]">{roleIcon(u.role)}</span>}
                  {u.name}
                </span>
              ))}
              {units.length > 5 && (
                <span className="text-[13px] text-zinc-600">+{units.length - 5}</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab content */}
      <div className="flex-1 overflow-hidden">
        {activeTab === 'chat' && (
          <Console units={units} wsEvent={wsEvent} />
        )}
        {activeTab === 'todo' && (
          <Placeholder text="작업이 생기면 할일 목록에 표시됩니다" />
        )}
{activeTab === 'runs' && (
          <Placeholder text="실행 기록이 여기에 표시됩니다" />
        )}
      </div>
    </div>
  );
}

function ProjectHeader({ project }: { project: Project | null }) {
  return (
    <div className="flex items-center gap-3 px-5 h-12 border-b border-zinc-800 shrink-0">
      <span className="text-[16px] font-semibold text-zinc-100 leading-none truncate">
        {project?.name ?? '…'}
      </span>
      {project?.rootPath && (
        <span className="text-[13px] text-zinc-500 font-mono truncate hidden sm:block">
          {project.rootPath}
        </span>
      )}
    </div>
  );
}

function TabBar({ activeTab, onTab }: { activeTab: ProjectTab; onTab: (t: ProjectTab) => void }) {
  return (
    <div className="flex items-end h-10 px-4 bg-zinc-800 border-b border-zinc-700 shrink-0 gap-1">
      {TABS.map((tab) => {
        const isActive = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            onClick={() => onTab(tab.id)}
            className={`px-3 h-full text-[14px] font-medium transition-colors relative shrink-0
              ${isActive
                ? 'text-zinc-100 border-b-2 border-blue-500'
                : 'text-zinc-400 hover:text-zinc-200 border-b-2 border-transparent'}`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

function Placeholder({ text }: { text: string }) {
  return (
    <div className="flex-1 h-full flex items-center justify-center">
      <p className="text-[14px] text-zinc-500">{text}</p>
    </div>
  );
}

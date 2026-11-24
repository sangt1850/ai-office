import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAppStore } from '../stores/app';
import type { Project, DoctorCheck } from '@ai-office/shared';

interface Props {
  doctor: { ok: boolean; checks: DoctorCheck[] } | null;
  onAddProject: () => void;
}

export function Sidebar({ doctor, onAddProject }: Props) {
  const { currentProjectId, sidebarCollapsed, setProject, toggleSidebar } = useAppStore();
  const [projects, setProjects] = useState<Project[]>([]);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    api<Project[]>('/api/projects').then(setProjects).catch(() => {});
  }, []);

  async function deleteProject(id: string) {
    try {
      await api(`/api/projects/${id}`, { method: 'DELETE' });
      setProjects((prev) => prev.filter((p) => p.id !== id));
      if (currentProjectId === id) setProject(null);
    } catch { /* ignore */ }
    setConfirmDelete(null);
    setContextMenu(null);
  }

  const collapsed = sidebarCollapsed;

  return (
    <div
      className="h-full flex flex-col bg-zinc-950 border-r border-zinc-800 shrink-0 transition-all duration-200"
      style={{ width: collapsed ? '48px' : '240px' }}
    >
      {/* Logo row */}
      <div className={`flex items-center border-b border-zinc-800 shrink-0 ${collapsed ? 'justify-center h-12' : 'h-12 px-3'}`}>
        {collapsed ? (
          <button
            onClick={toggleSidebar}
            className="w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[13px] font-bold tracking-tight hover:bg-zinc-700 transition-colors"
            title="사이드바 펼치기"
          >
            AO
          </button>
        ) : (
          <>
            <div className="w-7 h-7 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[13px] font-bold tracking-tight shrink-0">
              AO
            </div>
            <span className="ml-2.5 text-[14px] font-semibold text-zinc-200 tracking-tight flex-1 truncate">
              AI Office
            </span>
            <button
              onClick={toggleSidebar}
              className="w-8 h-8 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors text-[14px] shrink-0"
              title="사이드바 접기"
            >
              ◀
            </button>
          </>
        )}
      </div>

      {/* Office menu (above projects) */}
      {!collapsed ? (
        <div className="px-2 pt-3 pb-1">
          <div className="flex items-center gap-2 h-9 px-3 rounded-md text-zinc-500 cursor-default">
            <span className="text-[14px]">🏢</span>
            <span className="text-[14px] text-zinc-400">오피스</span>
            <span className="ml-auto text-[11px] text-zinc-600 bg-zinc-800 px-1.5 py-0.5 rounded">개발예정</span>
          </div>
        </div>
      ) : (
        <div className="px-1 pt-2">
          <div
            className="w-full flex items-center justify-center h-9 rounded-md text-zinc-500 text-[14px]"
            title="오피스 (개발예정)"
          >
            🏢
          </div>
        </div>
      )}

      {/* Project list */}
      <div className="flex-1 overflow-y-auto">
        {!collapsed && (
          <div className="px-3 pt-2 pb-1">
            <span className="text-[13px] font-semibold text-zinc-500 uppercase tracking-wider">
              프로젝트
            </span>
          </div>
        )}

        <div className={`${collapsed ? 'px-1 pt-2' : 'px-2'} space-y-0.5`}>
          {projects.map((p) => {
            const isActive = p.id === currentProjectId;
            const firstLetter = (p.name[0] ?? '?').toUpperCase();

            if (collapsed) {
              return (
                <button
                  key={p.id}
                  onClick={() => setProject(p.id)}
                  title={p.name}
                  className={`w-full flex items-center justify-center h-9 rounded-md transition-colors text-[14px] font-medium
                    ${isActive
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'}`}
                >
                  {firstLetter}
                </button>
              );
            }

            return (
              <div key={p.id} className="relative group">
                <button
                  onClick={() => setProject(p.id)}
                  onContextMenu={(e) => { e.preventDefault(); setContextMenu({ id: p.id, x: e.clientX, y: e.clientY }); }}
                  className={`w-full text-left flex items-center h-9 rounded-md transition-colors text-[14px] relative
                    ${isActive
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'}`}
                >
                  {isActive && (
                    <span className="absolute left-0 top-1 bottom-1 w-[2px] rounded-full bg-blue-500" />
                  )}
                  <span className={`truncate leading-none ${isActive ? 'pl-4' : 'pl-3'} flex-1`}>
                    {p.name}
                  </span>
                  <span
                    onClick={(e) => { e.stopPropagation(); setContextMenu({ id: p.id, x: e.clientX, y: e.clientY }); }}
                    className="opacity-0 group-hover:opacity-100 w-7 h-7 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-zinc-700 text-[16px] cursor-pointer shrink-0 mr-1 transition-colors"
                  >⋯</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Context menu */}
      {contextMenu && (
        <>
          <div className="fixed inset-0 z-[15]" onClick={() => { setContextMenu(null); setConfirmDelete(null); }} />
          <div
            className="fixed z-20 bg-zinc-800 border border-zinc-700 rounded-lg shadow-2xl py-1 min-w-[140px]"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            {confirmDelete === contextMenu.id ? (
              <div className="px-3 py-2 space-y-2">
                <div className="text-[13px] text-red-400">프로젝트를 삭제할까요?</div>
                <div className="flex gap-1.5">
                  <button onClick={() => deleteProject(contextMenu.id)} className="px-3 py-1.5 rounded-md bg-red-600 text-white text-[13px] hover:bg-red-500 transition-colors">삭제</button>
                  <button onClick={() => { setConfirmDelete(null); setContextMenu(null); }} className="px-3 py-1.5 rounded-md bg-zinc-700 text-zinc-300 text-[13px] hover:bg-zinc-600 transition-colors">취소</button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setConfirmDelete(contextMenu.id)}
                className="w-full text-left px-3 py-2 text-[13px] text-red-400 hover:bg-zinc-700 transition-colors"
              >
                프로젝트 삭제
              </button>
            )}
          </div>
        </>
      )}

      {/* Add project button */}
      <div className={`${collapsed ? 'px-1 pb-2' : 'px-2 pb-2'}`}>
        {collapsed ? (
          <button
            onClick={onAddProject}
            title="프로젝트 추가"
            className="w-full flex items-center justify-center h-9 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 transition-colors text-[16px]"
          >
            +
          </button>
        ) : (
          <button
            onClick={onAddProject}
            className="w-full text-left flex items-center gap-2 h-9 px-3 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 transition-colors text-[14px]"
          >
            <span className="text-[16px] leading-none">+</span>
            <span>프로젝트 추가</span>
          </button>
        )}
      </div>

      {/* Divider */}
      <div className="mx-3 border-t border-zinc-800" />

      {/* System status */}
      <div className={`${collapsed ? 'px-1 py-2' : 'px-3 py-3'}`}>
        {collapsed ? (
          <div
            className="flex items-center justify-center h-7"
            title={doctor ? (doctor.ok ? '시스템 정상' : '점검 필요') : '연결 중'}
          >
            <span
              className={`inline-block w-2 h-2 rounded-full
                ${doctor ? (doctor.ok ? 'bg-green-500' : 'bg-red-400') : 'bg-zinc-600'}`}
            />
          </div>
        ) : doctor ? (
          <div>
            <div className={`flex items-center gap-1.5 text-[13px] ${doctor.ok ? 'text-green-500' : 'text-red-400'}`}>
              <span className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${doctor.ok ? 'bg-green-500' : 'bg-red-400'}`} />
              <span>{doctor.ok ? '시스템 정상' : '점검 필요'}</span>
            </div>
            {!doctor.ok && (
              <div className="mt-1.5 space-y-1">
                {doctor.checks
                  .filter((c) => !c.ok)
                  .map((c) => (
                    <div key={c.name} className="text-[13px] text-red-400 leading-snug">
                      {c.name}: {c.detail}
                    </div>
                  ))}
              </div>
            )}
          </div>
        ) : (
          <div className="text-[13px] text-zinc-600">연결 중…</div>
        )}
      </div>
    </div>
  );
}

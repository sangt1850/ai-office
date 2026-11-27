import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import { useAppStore, type AppView } from '../stores/app';
import { onWsMessage } from '../lib/ws';
import { useStatuses, projectState, stateLabel, dotClass, textClass } from '../lib/status-store';
import type { Project, DoctorCheck } from '@ai-office/shared';
import { useLiveSample, levelClass } from '../lib/ops';

interface Props {
  doctor: { ok: boolean; checks: DoctorCheck[] } | null;
  onAddProject: () => void;
}

/** Extra nav entries (added by later phases). */
export interface NavItem {
  view: AppView;
  label: string;
  badge?: number;
}

export function Sidebar({ doctor, onAddProject }: Props) {
  const { currentProjectId, currentView, sidebarCollapsed, setProject, setCurrentView, toggleSidebar } = useAppStore();
  const [projects, setProjects] = useState<Project[]>([]);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const statuses = useStatuses();
  const sample = useLiveSample();
  const [proposals, setProposals] = useState<Record<string, number>>({});
  useEffect(() => {
    const loadCounts = () => api<Record<string, number>>('/api/ratchet/summary').then(setProposals).catch(() => {});
    loadCounts();
    return onWsMessage((m) => { if (m.type === 'ratchet.changed') loadCounts(); });
  }, []);
  const proposalTotal = Object.values(proposals).reduce((a, b) => a + b, 0);
  const [issueCounts, setIssueCounts] = useState<Record<string, { open: number; new24h: number; regressed: number }>>({});
  useEffect(() => {
    const loadIssues = () => api<{ byProject: Record<string, { open: number; new24h: number; regressed: number }> }>('/api/ops/issues/summary').then((r) => setIssueCounts(r.byProject)).catch(() => {});
    loadIssues();
    return onWsMessage((m) => { if (m.type === 'ops.issues' || m.type.startsWith('project.')) loadIssues(); });
  }, []);
  const openIssueTotal = Object.values(issueCounts).reduce((a, b) => a + b.open, 0);

  const load = useCallback(() => {
    api<Project[]>('/api/projects').then(setProjects).catch(() => {});
  }, []);

  useEffect(() => {
    load();
    return onWsMessage((msg) => { if (msg.type.startsWith('project.')) load(); });
  }, [load]);

  async function deleteProject(id: string) {
    try {
      await api(`/api/projects/${id}`, { method: 'DELETE' });
      setProjects((prev) => prev.filter((p) => p.id !== id));
      if (currentProjectId === id) setProject(null);
      setConfirmDelete(null);
      setContextMenu(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    }
  }

  const collapsed = sidebarCollapsed;
  const navButton = (view: AppView, label: string, icon: string, badge = 0) => {
    const active = currentView === view;
    return (
      <button
        key={view}
        onClick={() => setCurrentView(view)}
        title={label}
        aria-current={active ? 'page' : undefined}
        className={`w-full flex items-center h-9 rounded-md transition-colors text-[14px]
          ${collapsed ? 'justify-center' : 'gap-2 px-3 text-left'}
          ${active ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'}`}
      >
        <span className="text-[15px] leading-none w-4 text-center" aria-hidden="true">{icon}</span>
        {!collapsed && <span className="flex-1">{label}</span>}
        {!collapsed && badge > 0 && <span className="text-[11px] bg-blue-900 text-blue-100 rounded-full px-1.5" data-testid={`nav-badge-${view}`}>{badge}</span>}
      </button>
    );
  };

  return (
    <nav
      aria-label="사이드바"
      className="h-full flex flex-col bg-zinc-950 border-r border-zinc-800 shrink-0 transition-all duration-200"
      style={{ width: collapsed ? '52px' : '244px' }}
    >
      <div className={`flex items-center border-b border-zinc-800 shrink-0 h-12 ${collapsed ? 'justify-center' : 'px-3'}`}>
        {collapsed ? (
          <button onClick={toggleSidebar} className="w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[13px] font-bold hover:bg-zinc-700" title="사이드바 펼치기" aria-label="사이드바 펼치기">AO</button>
        ) : (
          <>
            <div className="w-7 h-7 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[13px] font-bold shrink-0">AO</div>
            <span className="ml-2.5 text-[14px] font-semibold text-zinc-200 flex-1 truncate">AI Office</span>
            <button onClick={toggleSidebar} className="w-8 h-8 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 text-[13px]" title="사이드바 접기" aria-label="사이드바 접기">&#9664;</button>
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {!collapsed && (
          <div className="flex items-center justify-between px-3 pt-3 pb-1">
            <span className="text-[12px] font-semibold text-zinc-500 tracking-wider">프로젝트</span>
            <button onClick={onAddProject} className="w-6 h-6 flex items-center justify-center rounded-md border border-zinc-700 text-zinc-300 hover:bg-zinc-800 text-[14px]" title="프로젝트 추가" aria-label="프로젝트 추가">+</button>
          </div>
        )}

        <ul className={`${collapsed ? 'px-1 pt-2' : 'px-2'} space-y-0.5`} aria-label="프로젝트 목록">
          {projects.map((p) => {
            const isActive = p.id === currentProjectId && currentView === 'project';
            const st = projectState(statuses, p.id);
            const label = stateLabel(st);
            if (collapsed) {
              return (
                <li key={p.id}>
                  <button
                    onClick={() => setProject(p.id)}
                    title={`${p.name}${label ? ` · ${label}` : ''}`}
                    className={`relative w-full flex items-center justify-center h-9 rounded-md text-[14px] font-medium ${isActive ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-900'}`}
                  >
                    {(p.name[0] ?? '?').toUpperCase()}
                    {st && <span className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full box-border ${dotClass(st)}`} />}
                  </button>
                </li>
              );
            }
            return (
              <li key={p.id} className={`relative group flex items-center rounded-md transition-colors
                    ${isActive ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-300 hover:bg-zinc-900'}
                    ${st?.state === 'waiting' && !st.seen ? 'ring-1 ring-red-800' : ''}`}>
                <button
                  data-testid={`project-${p.name}`}
                  data-state={st?.state ?? 'none'}
                  onClick={() => setProject(p.id)}
                  onContextMenu={(e) => { e.preventDefault(); setContextMenu({ id: p.id, x: e.clientX, y: e.clientY }); }}
                  aria-current={isActive ? 'page' : undefined}
                  className="flex-1 min-w-0 text-left flex items-center gap-2.5 min-h-[42px] py-1 pl-3 pr-1"
                >
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 box-border ${dotClass(st)}`} />
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="truncate text-[14px] leading-tight">{p.name}</span>
                    {label && <span className={`text-[11px] leading-tight ${textClass(st)}`}>{label}</span>}
                  </span>
                  {(issueCounts[p.id]?.open ?? 0) > 0 && <span className="text-[11px] bg-red-950 text-red-200 rounded-full px-1.5 shrink-0" data-testid={`project-issues-${p.name}`}>오류 {issueCounts[p.id]!.open}</span>}
                  {(proposals[p.id] ?? 0) > 0 && <span className="text-[11px] bg-blue-950 text-blue-200 rounded-full px-1.5 shrink-0" data-testid={`project-proposals-${p.name}`}>제안 {proposals[p.id]}</span>}
                </button>
                <button
                  aria-label={`${p.name} 메뉴`}
                  aria-haspopup="menu"
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setContextMenu({ id: p.id, x: r.left, y: r.bottom }); }}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 mr-1 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-zinc-700 text-[16px] shrink-0"
                >&#8943;</button>
              </li>
            );
          })}
          {projects.length === 0 && !collapsed && (
            <li className="px-3 py-2 text-[12px] text-zinc-600">등록된 프로젝트가 없습니다</li>
          )}
        </ul>
      </div>

      {contextMenu && (
        <>
          <div className="fixed inset-0 z-[15]" onClick={() => { setContextMenu(null); setConfirmDelete(null); setDeleteError(null); }} />
          <div role="menu" className="fixed z-20 bg-zinc-800 border border-zinc-700 rounded-lg shadow-2xl py-1 min-w-[180px]" style={{ left: contextMenu.x, top: contextMenu.y }}>
            {confirmDelete === contextMenu.id ? (
              <div className="px-3 py-2 space-y-2">
                <div className="text-[13px] text-red-300">프로젝트를 삭제할까요?</div>
                <div className="text-[12px] text-zinc-400 leading-snug">열린 터미널을 닫고 앱 기록을 지웁니다. 프로젝트 폴더의 파일은 지우지 않습니다.</div>
                {deleteError && <div className="text-[12px] text-red-400">{deleteError}</div>}
                <div className="flex gap-1.5">
                  <button onClick={() => deleteProject(contextMenu.id)} className="px-3 py-1.5 rounded-md bg-red-600 text-white text-[13px] hover:bg-red-500">삭제</button>
                  <button onClick={() => { setConfirmDelete(null); setContextMenu(null); }} className="px-3 py-1.5 rounded-md bg-zinc-700 text-zinc-300 text-[13px] hover:bg-zinc-600">취소</button>
                </div>
              </div>
            ) : (
              <button role="menuitem" onClick={() => setConfirmDelete(contextMenu.id)} className="w-full text-left px-3 py-2 text-[13px] text-red-400 hover:bg-zinc-700">
                프로젝트 삭제
              </button>
            )}
          </div>
        </>
      )}

      <div className={`${collapsed ? 'px-1' : 'px-2'} pb-1 space-y-0.5`}>
        {collapsed && (
          <button onClick={onAddProject} title="프로젝트 추가" aria-label="프로젝트 추가" className="w-full flex items-center justify-center h-9 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 text-[16px]">+</button>
        )}
        {!collapsed && <div className="px-3 pt-2 pb-0.5 text-[11px] font-semibold text-zinc-600 tracking-wider">운영</div>}
        {navButton('dashboard', '대시보드', '▦')}
        {navButton('system', '시스템', '◔')}
        {navButton('issues', '오류 이슈', '⚠', openIssueTotal)}
        {navButton('devservers', '개발 서버·포트', '▶')}
        {navButton('probes', '헬스체크', '♥')}
        {navButton('git', 'Git 현황', '⎇')}
        {!collapsed && <div className="px-3 pt-2 pb-0.5 text-[11px] font-semibold text-zinc-600 tracking-wider">하네스</div>}
        {collapsed && <div className="mx-2 my-1 border-t border-zinc-800" />}
        {navButton('global', '내 하네스', '◎')}
        {navButton('proposals', '제안함', '✦', proposalTotal)}
        {navButton('health', '하네스 점검', '✓')}
        {collapsed && <div className="mx-2 my-1 border-t border-zinc-800" />}
        {navButton('settings', '설정', '⚙')}
      </div>

      <div className="mx-3 border-t border-zinc-800" />
      <div className={`${collapsed ? 'px-1 py-2' : 'px-3 py-3'}`}>
        {collapsed ? (
          <div className="flex items-center justify-center h-7" title={doctor ? (doctor.ok ? '환경 정상' : '환경 점검 필요') : '연결 중'}>
            <span className={`inline-block w-2 h-2 rounded-full ${doctor ? (doctor.ok ? 'bg-green-500' : 'bg-red-400') : 'bg-zinc-600'}`} />
          </div>
        ) : doctor ? (
          <>
          {sample && (
            <button onClick={() => setCurrentView('dashboard')} className="w-full flex gap-3 text-[12px] mb-1.5 text-left" title="대시보드 보기" data-testid="sidebar-metrics">
              <span className="text-zinc-500">CPU <span className={`tabular-nums ${levelClass(sample.cpu)}`}>{Math.round(sample.cpu)}%</span></span>
              <span className="text-zinc-500">RAM <span className={`tabular-nums ${levelClass(sample.mem, 75, 90)}`}>{Math.round(sample.mem)}%</span></span>
              {sample.temp !== null && <span className="text-zinc-500">{Math.round(sample.temp)}℃</span>}
            </button>
          )}
          <button onClick={() => setCurrentView('settings')} className="w-full text-left" title="환경 점검 보기">
            <div className={`flex items-center gap-1.5 text-[13px] ${doctor.ok ? 'text-green-500' : 'text-red-400'}`}>
              <span className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${doctor.ok ? 'bg-green-500' : 'bg-red-400'}`} />
              <span>{doctor.ok ? '환경 정상' : '환경 점검 필요'}</span>
            </div>
            {!doctor.ok && (
              <div className="mt-1.5 space-y-1">
                {doctor.checks.filter((c) => !c.ok).map((c) => (
                  <div key={c.name} className="text-[12px] text-red-400 leading-snug">{c.name}: {c.detail}</div>
                ))}
              </div>
            )}
          </button>
          </>
        ) : (
          <div className="text-[13px] text-zinc-600">연결 중...</div>
        )}
      </div>
    </nav>
  );
}

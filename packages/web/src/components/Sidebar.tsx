import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import { useAppStore, type AppView } from '../stores/app';
import { NAV_GROUPS, groupOf, useNavCounts, type NavGroup } from '../lib/nav';
import { onWsMessage } from '../lib/ws';
import { useStatuses, projectState, stateLabel, dotClass, textClass } from '../lib/status-store';
import type { Project, DoctorCheck } from '@ai-office/shared';
import { useLiveSample, levelClass } from '../lib/ops';
import type { Layout } from '../lib/layout';

interface Props {
  doctor: { ok: boolean; checks: DoctorCheck[] } | null;
  onAddProject: () => void;
  layout: Layout;
}

/** Extra nav entries (added by later phases). */
export interface NavItem {
  view: AppView;
  label: string;
  badge?: number;
}

export function Sidebar({ doctor, onAddProject, layout }: Props) {
  const { currentProjectId, currentView, sidebarCollapsed, setProject, setCurrentView, openGroup, toggleSidebar, drawerOpen, setDrawerOpen } = useAppStore();
  const [projects, setProjects] = useState<Project[]>([]);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const statuses = useStatuses();
  const sample = useLiveSample();
  const { proposals, issues: issueCounts, badge } = useNavCounts();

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

  const live = Object.values(statuses);
  const officeWorking = live.filter((s) => s.state === 'working').length;
  const officeWaiting = live.filter((s) => s.state === 'waiting' && !s.seen).length;
  const phone = layout === 'phone';
  const collapsed = layout === 'tablet' || (layout === 'desktop' && sidebarCollapsed);
  const activeGroup = groupOf(currentView);
  const navButton = (key: string, label: string, icon: string, active: boolean, onClick: () => void, badge = 0) => {
    return (
      <button
        key={key}
        onClick={onClick}
        title={label}
        aria-current={active ? 'page' : undefined}
        className={`w-full flex items-center h-11 rounded-md transition-colors text-[15px]
          ${collapsed ? 'justify-center' : 'gap-3 px-3 text-left'}
          ${active ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'}`}
      >
        <span className="text-[16px] leading-none w-5 text-center" aria-hidden="true">{icon}</span>
        {!collapsed && <span className="flex-1">{label}</span>}
        {!collapsed && badge > 0 && <span className="count bg-blue-900 text-blue-100" data-testid={`nav-badge-${key}`}>{badge}</span>}
      </button>
    );
  };

  return (
    <nav
      aria-label="사이드바"
      aria-hidden={phone && !drawerOpen ? true : undefined}
      inert={phone && !drawerOpen ? true : undefined}
      className={`flex flex-col bg-zinc-950 border-r border-zinc-800 shrink-0 motion-safe:transition-[width,transform] duration-200
        ${phone ? `fixed inset-y-0 left-0 z-40 w-[288px] max-w-[85vw] shadow-2xl ${drawerOpen ? 'translate-x-0' : '-translate-x-full'}` : 'h-full'}`}
      style={phone ? undefined : { width: collapsed ? '64px' : '256px' }}
    >
      <div className={`flex items-center border-b border-zinc-800 shrink-0 h-14 ${collapsed ? 'justify-center' : 'px-4'}`}>
        {collapsed ? (
          layout === 'desktop'
            ? <button onClick={toggleSidebar} className="w-9 h-9 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[14px] font-bold hover:bg-zinc-700" title="사이드바 펼치기" aria-label="사이드바 펼치기">AO</button>
            : <div className="w-9 h-9 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[14px] font-bold" aria-hidden="true">AO</div>
        ) : (
          <>
            <div className="w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center text-[14px] font-bold shrink-0">AO</div>
            <span className="ml-3 text-[16px] font-semibold text-zinc-100 flex-1 truncate">AI Office</span>
            {phone
              ? <button onClick={() => setDrawerOpen(false)} className="btn btn-icon text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 text-[20px]" title="메뉴 닫기" aria-label="메뉴 닫기">×</button>
              : <button onClick={toggleSidebar} className="btn btn-icon btn-sm text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 text-[12px]" title="사이드바 접기" aria-label="사이드바 접기">&#9664;</button>}
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className={`px-2 ${collapsed ? 'pt-2' : 'pt-3'}`}>
          <button
            onClick={() => setCurrentView('office')}
            title={`오피스${officeWorking ? ` · 작업중 ${officeWorking}` : ''}${officeWaiting ? ` · 입력 대기 ${officeWaiting}` : ''}`}
            aria-current={currentView === 'office' ? 'page' : undefined}
            data-testid="nav-office"
            className={`relative w-full flex items-center h-11 rounded-md transition-colors text-[15px]
              ${collapsed ? 'justify-center' : 'gap-3 px-3 text-left'}
              ${currentView === 'office' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'}`}
          >
            <span className="text-[16px] leading-none w-5 text-center" aria-hidden="true">⌂</span>
            {!collapsed && <span className="flex-1">오피스</span>}
            {!collapsed && officeWorking > 0 && <span className="text-[13px] tabular-nums text-amber-300" data-testid="nav-office-working">작업중 {officeWorking}</span>}
            {officeWaiting > 0 && <span className={`${collapsed ? 'absolute top-1.5 right-1.5' : ''} w-2 h-2 rounded-full bg-red-400`} data-testid="nav-office-waiting" />}
          </button>
        </div>
        {!collapsed && (
          <div className="flex items-center justify-between pl-4 pr-3 pt-4 pb-2">
            <span className="text-[13px] font-medium text-zinc-400">프로젝트</span>
            <button onClick={onAddProject} className="w-8 h-8 flex items-center justify-center rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 text-[17px] leading-none" title="프로젝트 추가" aria-label="프로젝트 추가">+</button>
          </div>
        )}

        <ul className={`${collapsed ? 'px-2 pt-2' : 'px-2'} space-y-0.5`} aria-label="프로젝트 목록">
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
                    className={`relative w-full flex items-center justify-center h-11 rounded-md text-[15px] font-medium ${isActive ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-900'}`}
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
                  className="flex-1 min-w-0 text-left flex items-center gap-3 min-h-[52px] py-2 pl-3 pr-1"
                >
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 box-border ${dotClass(st)}`} />
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="truncate text-[15px] font-medium leading-5">{p.name}</span>
                    {label && <span className={`text-[13px] leading-5 ${textClass(st)}`}>{label}</span>}
                  </span>
                  {(issueCounts[p.id]?.open ?? 0) > 0 && <span className="badge rounded-full bg-red-950 text-red-200" data-testid={`project-issues-${p.name}`}>오류 {issueCounts[p.id]!.open}</span>}
                  {(proposals[p.id] ?? 0) > 0 && <span className="badge rounded-full bg-blue-950 text-blue-200" data-testid={`project-proposals-${p.name}`}>제안 {proposals[p.id]}</span>}
                </button>
                <button
                  aria-label={`${p.name} 메뉴`}
                  aria-haspopup="menu"
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setContextMenu({ id: p.id, x: r.left, y: r.bottom }); }}
                  className={`${phone ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'} w-8 h-8 mr-1 flex items-center justify-center rounded-md text-zinc-400 hover:text-zinc-300 hover:bg-zinc-700 text-[17px] shrink-0`}
                >&#8943;</button>
              </li>
            );
          })}
          {projects.length === 0 && !collapsed && (
            <li className="px-3 py-2 text-[13px] text-zinc-500">등록된 프로젝트가 없습니다</li>
          )}
        </ul>
      </div>

      {contextMenu && (
        <>
          <div className="fixed inset-0 z-[15]" onClick={() => { setContextMenu(null); setConfirmDelete(null); setDeleteError(null); }} />
          <div role="menu" className="fixed z-20 bg-zinc-800 border border-zinc-700 rounded-lg shadow-2xl py-1 min-w-[180px]" style={{ left: contextMenu.x, top: contextMenu.y }}>
            {confirmDelete === contextMenu.id ? (
              <div className="px-3 py-2 space-y-2">
                <div className="text-[14px] text-red-300">프로젝트를 삭제할까요?</div>
                <div className="text-[13px] text-zinc-400 leading-snug">열린 터미널을 닫고 앱 기록을 지웁니다. 프로젝트 폴더의 파일은 지우지 않습니다.</div>
                {deleteError && <div className="text-[13px] text-red-400">{deleteError}</div>}
                <div className="flex gap-1.5">
                  <button onClick={() => deleteProject(contextMenu.id)} className="btn btn-sm btn-danger-solid">삭제</button>
                  <button onClick={() => { setConfirmDelete(null); setContextMenu(null); }} className="btn btn-sm bg-zinc-700 text-zinc-300 hover:bg-zinc-600">취소</button>
                </div>
              </div>
            ) : (
              <button role="menuitem" onClick={() => setConfirmDelete(contextMenu.id)} className="w-full text-left px-3 py-2 text-[14px] text-red-400 hover:bg-zinc-700">
                프로젝트 삭제
              </button>
            )}
          </div>
        </>
      )}

      <div className={`${collapsed ? 'px-2' : 'px-2'} py-2 space-y-0.5 border-t border-zinc-800`}>
        {collapsed && (
          <button onClick={onAddProject} title="프로젝트 추가" aria-label="프로젝트 추가" className="w-full flex items-center justify-center h-9 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900 text-[17px]">+</button>
        )}
        {collapsed && <div className="mx-2 my-1 border-t border-zinc-800" />}
        {(Object.keys(NAV_GROUPS) as NavGroup[]).map((g) => {
          const group = NAV_GROUPS[g];
          const count = group.tabs.reduce((n, t) => n + (badge[t.view] ?? 0), 0);
          return navButton(g, group.label, group.icon, activeGroup === g, () => openGroup(g), count);
        })}
        {navButton('settings', '설정', '⚙', currentView === 'settings', () => setCurrentView('settings'))}
      </div>

      <div className={`border-t border-zinc-800 ${collapsed ? 'px-2 py-2' : 'px-4 py-3'}`}>
        {collapsed ? (
          <div className="flex items-center justify-center h-7" title={doctor ? (doctor.ok ? '환경 정상' : '환경 점검 필요') : '연결 중'}>
            <span className={`inline-block w-2 h-2 rounded-full ${doctor ? (doctor.ok ? 'bg-green-500' : 'bg-red-400') : 'bg-zinc-600'}`} />
          </div>
        ) : doctor ? (
          <>
          {sample && (
            <button onClick={() => setCurrentView('dashboard')} className="w-full flex gap-3 text-[13px] mb-1.5 text-left" title="대시보드 보기" data-testid="sidebar-metrics">
              <span className="text-zinc-400">CPU <span className={`tabular-nums ${levelClass(sample.cpu)}`}>{Math.round(sample.cpu)}%</span></span>
              <span className="text-zinc-400">RAM <span className={`tabular-nums ${levelClass(sample.mem, 75, 90)}`}>{Math.round(sample.mem)}%</span></span>
              {sample.temp !== null && <span className="text-zinc-400">{Math.round(sample.temp)}℃</span>}
            </button>
          )}
          <button onClick={() => setCurrentView('settings')} className="w-full text-left" title="환경 점검 보기">
            <div className={`flex items-center gap-1.5 text-[14px] ${doctor.ok ? 'text-green-500' : 'text-red-400'}`}>
              <span className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${doctor.ok ? 'bg-green-500' : 'bg-red-400'}`} />
              <span>{doctor.ok ? '환경 정상' : '환경 점검 필요'}</span>
            </div>
            {!doctor.ok && (
              <div className="mt-1.5 space-y-1">
                {doctor.checks.filter((c) => !c.ok).map((c) => (
                  <div key={c.name} className="text-[13px] text-red-400 leading-snug">{c.name}: {c.detail}</div>
                ))}
              </div>
            )}
          </button>
          </>
        ) : (
          <div className="text-[14px] text-zinc-500">연결 중...</div>
        )}
      </div>
    </nav>
  );
}

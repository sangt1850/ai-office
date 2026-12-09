import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Project, TerminalStatus } from '@ai-office/shared';
import { api } from '../../api/client';
import { onWsMessage } from '../../lib/ws';
import { useStatuses, stateLabel, dotClass, textClass } from '../../lib/status-store';
import { useAppStore } from '../../stores/app';
import { useSettingsStore } from '../../stores/settings';
import { BUILTIN_SEATS, agentIdOf, assignSeats, loadSeats, saveSeats, sceneStatus, urgency } from '../../lib/office';
import { OfficeScene, type OfficeSceneHandle } from './OfficeScene';
import { Terminal } from '../Terminal';
import type { AgentSummary } from './living-scene/scene-engine';

/** Terminal drawer slide duration */
const DRAWER_MS = 220;

interface Seat {
  seat: number;
  status: TerminalStatus;
  project: string;
  title: string;
}

/**
 * One living-scene character per open terminal, plus a seat list. Clicking a
 * character or a seat slides that terminal in from the right, over the scene.
 */
export function OfficeView() {
  const office = useSettingsStore((s) => s.office);
  const openTerminal = useAppStore((s) => s.openTerminal);
  const openSettings = useAppStore((s) => s.openSettings);
  const statuses = useStatuses();
  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const sceneRef = useRef<OfficeSceneHandle>(null);
  const remembered = useRef<Record<string, number>>(loadSeats());
  /** agentId → last posted "status|title", so the scene only hears changes */
  const posted = useRef(new Map<string, string>());
  /** ptyId shown in the right panel instead of the seat list */
  const [openPty, setOpenPty] = useState<string | null>(null);
  /** Drawer slid in; it mounts off-screen first and slides out before unmounting */
  const [shown, setShown] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const load = () => api<Project[]>('/api/projects').then(setProjects).catch(() => {});
    load();
    return onWsMessage((m) => { if (m.type.startsWith('project.')) load(); });
  }, []);

  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const live = useMemo(() => Object.values(statuses).filter((s) =>
    s.state !== 'ended' && (office.projects === 'all' || office.projects.includes(s.projectId)),
  ), [statuses, office.projects]);

  const seats: Seat[] = useMemo(() => {
    const map = assignSeats(live, remembered.current);
    return live.map((s) => {
      const project = names.get(s.projectId) ?? '프로젝트';
      return {
        seat: map[s.ptyId]!,
        status: s,
        project,
        // short tag in the scene; the roster keeps the full terminal label
        title: office.label === 'project' ? project : `${project}·${s.index}`,
      };
    });
  }, [live, names, office.label]);

  // Remember seats across reloads (skip the empty list seen before statuses load)
  useEffect(() => {
    if (seats.length === 0) return;
    const next = Object.fromEntries(seats.map((s) => [s.status.ptyId, s.seat]));
    remembered.current = next;
    saveSeats(next);
  }, [seats]);

  const sync = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const want = new Map(seats.map((s) => [agentIdOf(s.seat), s]));
    for (const id of [...posted.current.keys()]) {
      if (want.has(id)) continue;
      scene.postEvent({ agentId: id, status: 'idle' });
      scene.removeAgent(id); // only removes characters added past the built-in ten
      posted.current.delete(id);
    }
    for (const [id, s] of want) {
      const status = sceneStatus(s.status);
      const sig = `${status}|${s.title}`;
      if (posted.current.get(id) === sig) continue;
      if (s.seat > BUILTIN_SEATS) scene.ensureAgent(id);
      scene.postEvent({ agentId: id, status, title: s.title });
      posted.current.set(id, sig);
    }
  }, [seats]);

  useEffect(() => { sync(); }, [sync]);

  // A rebuilt room (theme change) starts empty: post everything again
  const onReady = useCallback(() => { posted.current.clear(); sync(); }, [sync]);

  const opened = openPty ? seats.find((s) => s.status.ptyId === openPty) ?? null : null;
  // The terminal ended (or got filtered out): back to the seat list
  useEffect(() => { if (openPty && !opened) { setShown(false); setOpenPty(null); } }, [openPty, opened]);
  // Slide in on the frame after mounting (so the transition has a start position)
  useEffect(() => {
    if (!openPty || shown) return;
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setShown(true)); });
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
  }, [openPty, shown]);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const openPanel = useCallback((ptyId: string) => {
    window.clearTimeout(closeTimer.current);
    setOpenPty(ptyId); // already open: just switches terminal
  }, []);
  const closePanel = useCallback(() => {
    setShown(false);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpenPty(null), DRAWER_MS);
  }, []);
  const onPick = useCallback((agentId: string) => {
    const s = seats.find((x) => agentIdOf(x.seat) === agentId);
    if (s) openPanel(s.status.ptyId);
  }, [seats, openPanel]);

  const agentBySeat = useMemo(() => new Map(agents.map((a) => [a.agentId, a])), [agents]);
  const ordered = useMemo(() => [...seats].sort((a, b) => urgency(a.status) - urgency(b.status) || a.seat - b.seat), [seats]);
  const working = seats.filter((s) => s.status.state === 'working').length;
  const waiting = seats.filter((s) => s.status.state === 'waiting').length;

  return (
    <div className="relative flex-1 min-h-0 flex flex-col md:flex-row bg-zinc-950 overflow-hidden" data-testid="office-view">
      <section className="relative h-[45vh] md:h-auto md:flex-1 min-w-0 min-h-0" aria-label="오피스 장면">
        <OfficeScene ref={sceneRef} theme={office.theme} time={office.time} motion={office.motion} onUpdate={setAgents} onReady={onReady} onPick={onPick} />
        <div className="absolute top-3 left-3 flex items-center gap-2 rounded-full bg-black/55 backdrop-blur px-3 h-8 text-[13px] text-zinc-100" data-testid="office-hud">
          <span className="font-semibold">오피스</span>
          <span className="text-zinc-400">·</span>
          <span>작업중 <span className="tabular-nums text-amber-300">{working}</span></span>
          {waiting > 0 && <span className="text-red-300">입력 대기 <span className="tabular-nums">{waiting}</span></span>}
        </div>
        <button onClick={() => openSettings('office')} className="absolute top-3 right-3 rounded-full bg-black/55 backdrop-blur px-3 h-8 text-[13px] text-zinc-200 hover:text-white" data-testid="office-open-settings">
          오피스 설정
        </button>
      </section>


      <aside className={`flex md:w-[300px] shrink-0 flex-1 md:flex-none min-h-0 flex-col border-t md:border-t-0 md:border-l border-zinc-800 bg-zinc-950`} aria-label="좌석표">
        <div className="flex items-baseline justify-between px-4 pt-4 pb-2">
          <h2 className="text-[15px] font-semibold text-zinc-100">좌석표</h2>
          <span className="text-[13px] text-zinc-500">터미널 {seats.length}개</span>
        </div>
        <ul className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5" data-testid="office-roster">
          {ordered.map(({ seat, status, project, title }) => {
            const agent = agentBySeat.get(agentIdOf(seat));
            const alert = status.state === 'waiting' && !status.seen;
            return (
              <li key={status.ptyId}>
                <button
                  onClick={() => openPanel(status.ptyId)}
                  data-testid={`office-seat-${seat}`}
                  data-state={status.state}
                  title={`${title} 터미널 열기`}
                  className={`w-full flex items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-zinc-900 ${alert ? 'ring-1 ring-red-800' : ''}`}
                >
                  <span className="w-6 text-[12px] font-mono tabular-nums text-zinc-500 text-right shrink-0">{String(seat).padStart(2, '0')}</span>
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 box-border ${dotClass(status)}`} />
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-[14px] font-medium text-zinc-100">{project} <span className="text-zinc-500 font-normal">· {status.label}</span></span>
                    <span className="block truncate text-[13px] text-zinc-400">{agent ? `${agent.name} · ${agent.action || '쉬는 중'}` : '자리로 가는 중'}</span>
                  </span>
                  <span className={`text-[13px] shrink-0 ${textClass(status)}`}>{stateLabel(status)}</span>
                </button>
              </li>
            );
          })}
          {seats.length === 0 && (
            <li className="px-3 py-3 text-[13px] text-zinc-500 leading-relaxed" data-testid="office-empty">
              열린 터미널이 없습니다. 프로젝트에서 터미널을 열면 캐릭터가 자리를 잡습니다.
            </li>
          )}
        </ul>
      </aside>

      {/* Terminal drawer: slides over the scene and seat list instead of resizing them */}
      {opened && (
        <aside
          className={`absolute inset-y-0 right-0 z-20 w-full md:w-[min(760px,62%)] flex flex-col border-l border-zinc-800 bg-zinc-950 shadow-[-12px_0_32px_rgba(0,0,0,.45)] transition-transform ease-out ${shown ? 'translate-x-0' : 'translate-x-full'}`}
          style={{ transitionDuration: `${DRAWER_MS}ms` }}
          aria-label="터미널"
          data-testid="office-terminal"
        >
          <div className="flex items-center gap-2 px-3 h-11 border-b border-zinc-800 shrink-0">
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 box-border ${dotClass(opened.status)}`} />
            <span className="flex-1 min-w-0 truncate text-[14px] font-medium text-zinc-100">
              <span className="font-mono text-[12px] text-zinc-500 mr-1.5">{String(opened.seat).padStart(2, '0')}</span>
              {opened.project} <span className="text-zinc-500 font-normal">· {opened.status.label}</span>
            </span>
            <span className={`text-[13px] shrink-0 ${textClass(opened.status)}`}>{stateLabel(opened.status)}</span>
            <button onClick={() => openTerminal(opened.status.projectId, opened.status.ptyId)} data-testid="office-terminal-goto"
              className="shrink-0 rounded-md px-2 h-7 text-[13px] text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100" title="프로젝트 화면에서 이 터미널 열기">
              프로젝트에서 열기
            </button>
            <button onClick={closePanel} data-testid="office-terminal-close" aria-label="터미널 닫고 좌석표 보기" title="닫기 (좌석표로)"
              className="shrink-0 w-7 h-7 rounded-md text-[16px] leading-none text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">✕</button>
          </div>
          <div className="flex-1 min-h-0 relative">
            <div className="absolute inset-0">
              {/* keyed so switching characters attaches a fresh xterm to the other pty */}
              <Terminal key={opened.status.ptyId} ptyId={opened.status.ptyId} projectId={opened.status.projectId} visible />
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}

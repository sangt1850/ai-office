import { useEffect, useRef, useState } from 'react';
import type { Project, TerminalStatus } from '@ai-office/shared';
import { api } from '../api/client';
import { onWsMessage } from '../lib/ws';
import { useAppStore } from '../stores/app';
import { useSettingsStore } from '../stores/settings';
import { stateLabel } from '../lib/status-store';

interface Toast {
  id: string;
  projectId: string;
  ptyId: string;
  title: string;
  body: string;
  kind: 'waiting' | 'done' | 'ops';
  /** For ops toasts: where "보기" goes */
  view?: 'dashboard' | 'system' | 'issues';
  issueId?: number;
}

const TOAST_MS = 8000;

/** Is the user currently looking at this terminal? */
export function isViewing(s: Pick<TerminalStatus, 'projectId' | 'ptyId'>): boolean {
  const st = useAppStore.getState();
  return document.visibilityState === 'visible'
    && st.currentView === 'project'
    && st.currentProjectId === s.projectId
    && st.activeTab === 'terminal'
    && st.activeTerminal[s.projectId] === s.ptyId;
}

export function Notifier() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const projects = useRef<Record<string, string>>({});
  /** ptyId → notified while unseen (one browser notification until the user looks) */
  const notified = useRef<Set<string>>(new Set());
  const openTerminal = useAppStore((s) => s.openTerminal);

  useEffect(() => {
    const load = () => api<Project[]>('/api/projects').then((list) => {
      projects.current = Object.fromEntries(list.map((p) => [p.id, p.name]));
    }).catch(() => {});
    void load();
    return onWsMessage((msg) => {
      if (msg.type.startsWith('project.')) { void load(); return; }
      if (msg.type === 'ops.issue.new') {
        if (!useSettingsStore.getState().notify.ops) return;
        const i = msg['issue'] as { id: number; projectId: string; title: string };
        const regressed = msg['event'] === 'regressed';
        const name = projects.current[i.projectId] ?? '프로젝트';
        const title = `${name}: ${regressed ? '오류 재발' : '새 오류'}`;
        showBrowserNotification(title, i.title, () => useAppStore.getState().openIssues({ issueId: i.id }));
        const t: Toast = { id: `issue:${i.id}:${Date.now()}`, projectId: i.projectId, ptyId: `issue:${i.id}`, title, body: i.title, kind: 'ops', view: 'issues', issueId: i.id };
        setToasts((prev) => [...prev.filter((x) => x.ptyId !== t.ptyId), t].slice(-4));
        setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== t.id)), TOAST_MS);
        return;
      }
      if (msg.type === 'ops.alert') {
        if (!useSettingsStore.getState().notify.ops) return;
        const a = msg['alert'] as { key: string; level: string; message: string; since: number };
        const on = msg['active'] === true;
        const title = on ? '운영 경고' : '경고 해소';
        if (on) showBrowserNotification(`${title}: ${a.message}`, a.message, () => useAppStore.getState().setCurrentView('dashboard'));
        const t: Toast = { id: `ops:${a.key}:${on ? a.since : Date.now()}`, projectId: '', ptyId: `ops:${a.key}`, title, body: a.message, kind: 'ops', view: 'dashboard' };
        setToasts((prev) => [...prev.filter((x) => x.ptyId !== t.ptyId), t].slice(-4));
        setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== t.id)), TOAST_MS);
        return;
      }
      if (msg.type !== 'terminal.status') return;
      const s = msg['status'] as TerminalStatus;
      if (s.seen || (s.state !== 'waiting' && s.state !== 'done')) {
        if (s.seen) notified.current.delete(s.ptyId);
        return;
      }
      const prefs = useSettingsStore.getState().notify;
      const kind = s.state === 'waiting' ? 'waiting' : 'done';
      if (kind === 'waiting' && !prefs.waiting) return;
      if (kind === 'done' && !prefs.done) return;
      if (isViewing(s) && !prefs.whenVisible) return;

      const name = projects.current[s.projectId] ?? '프로젝트';
      const title = kind === 'waiting'
        ? `${name}: ${s.waitReason === 'permission' ? '권한을 기다립니다' : '입력을 기다립니다'}`
        : `${name}: 작업 완료`;
      const body = `${s.label}${s.lastTool && kind === 'waiting' ? ` · ${s.lastTool}` : ''} · ${stateLabel(s)}`;

      const key = `${s.ptyId}`;
      if (!notified.current.has(key)) {
        notified.current.add(key);
        showBrowserNotification(title, body, () => openTerminal(s.projectId, s.ptyId));
      }
      const t: Toast = { id: `${s.ptyId}:${s.changedAt}`, projectId: s.projectId, ptyId: s.ptyId, title, body, kind };
      setToasts((prev) => [...prev.filter((x) => x.ptyId !== s.ptyId), t].slice(-4));
      setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== t.id)), TOAST_MS);
    });
  }, [openTerminal]);

  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-3 right-3 md:bottom-5 md:right-5 z-50 flex flex-col gap-2 w-[min(360px,calc(100vw-24px))] md:w-[360px] md:max-w-[calc(100vw-40px)]" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          data-testid="toast"
          className={`flex items-center gap-3 px-4 py-3 rounded-lg border shadow-xl ${t.kind === 'waiting' ? 'bg-red-950 border-red-800' : t.kind === 'ops' ? 'bg-amber-950 border-amber-800' : 'bg-emerald-950 border-emerald-800'}`}
        >
          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${t.kind === 'waiting' ? 'bg-red-400' : t.kind === 'ops' ? 'bg-amber-400' : 'bg-emerald-400'}`} />
          <div className="flex-1 min-w-0">
            <div className="text-[14px] font-semibold text-zinc-100 truncate">{t.title}</div>
            <div className="text-[13px] text-zinc-300 truncate">{t.body}</div>
          </div>
          <button
            onClick={() => {
              if (t.view === 'issues') useAppStore.getState().openIssues(t.issueId ? { issueId: t.issueId } : null);
              else if (t.view) useAppStore.getState().setCurrentView(t.view);
              else openTerminal(t.projectId, t.ptyId);
              setToasts((p) => p.filter((x) => x.id !== t.id));
            }}
            className="text-[14px] text-zinc-100 underline underline-offset-2 hover:text-white shrink-0"
          >
            보기
          </button>
          <button aria-label="알림 닫기" onClick={() => setToasts((p) => p.filter((x) => x.id !== t.id))} className="btn btn-sm btn-icon text-zinc-400 hover:text-white">×</button>
        </div>
      ))}
    </div>
  );
}

function showBrowserNotification(title: string, body: string, onClick: () => void): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag: title });
    n.onclick = () => { window.focus(); onClick(); n.close(); };
  } catch { /* some browsers block constructor */ }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  return Notification.requestPermission();
}

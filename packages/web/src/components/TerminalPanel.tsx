import { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../api/client';
import { Terminal } from './Terminal';
import { ResumeDialog } from './ResumeDialog';
import { useAppStore } from '../stores/app';
import { onWsMessage, onWsStatus, isWsOpen } from '../lib/ws';
import { useStatuses, dotClass, stateLabel } from '../lib/status-store';
import type { Account } from '@ai-office/shared';

interface Props {
  projectId: string;
}

interface Tab {
  ptyId: string;
  index: number;
  label: string;
}

/** Projects whose first terminal was already auto-created in this page session. */
const autoCreated = new Set<string>();

export function TerminalPanel({ projectId }: Props) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const creatingRef = useRef(false);
  /** Tabs the user closed: late status messages for them must not bring the tab back. */
  const closedRef = useRef(new Set<string>());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [wsReady, setWsReady] = useState(isWsOpen());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showResume, setShowResume] = useState(false);
  const [menu, setMenu] = useState<{ tab: Tab; x: number; y: number } | null>(null);
  const activeId = useAppStore((s) => s.activeTerminal[projectId] ?? null);
  const setActiveTerminal = useAppStore((s) => s.setActiveTerminal);
  const statuses = useStatuses();

  const setActiveId = useCallback((id: string | null) => setActiveTerminal(projectId, id), [projectId, setActiveTerminal]);

  useEffect(() => onWsStatus(setWsReady), []);

  useEffect(() => {
    api<Account[]>('/api/accounts').then(setAccounts).catch(() => {});
  }, []);

  const createTab = useCallback(async (opts: { accountId?: string; resumeSessionId?: string } = {}) => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { cols: 120, rows: 30, ...opts };
      const result = await api<Tab>(`/api/projects/${projectId}/terminal`, { method: 'POST', body: JSON.stringify(body) });
      setTabs((prev) => (prev.some((t) => t.ptyId === result.ptyId) ? prev : [...prev, result]));
      setActiveId(result.ptyId);
    } catch (err) {
      setError(errorText(err));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }, [projectId, setActiveId]);

  // Load open terminals; create the first one only if the project has none.
  useEffect(() => {
    let cancelled = false;
    api<Tab[]>(`/api/projects/${projectId}/terminals`)
      .then((list) => {
        if (cancelled) return;
        setTabs(list);
        setLoaded(true);
        const current = useAppStore.getState().activeTerminal[projectId];
        if (list.length > 0) {
          if (!current || !list.some((t) => t.ptyId === current)) setActiveId(list[list.length - 1]!.ptyId);
        } else if (!autoCreated.has(projectId)) {
          autoCreated.add(projectId);
          void createTab();
        }
      })
      .catch((err) => { if (!cancelled) { setLoaded(true); setError(errorText(err)); } });
    return () => { cancelled = true; };
  }, [projectId, createTab, setActiveId]);

  // Keep tabs in sync with the server (exits, terminals opened elsewhere, renames)
  useEffect(() => onWsMessage((msg) => {
    if ((msg.type === 'pty.exited' || msg.type === 'terminal.removed') && typeof msg['ptyId'] === 'string') {
      const gone = msg['ptyId'];
      setTabs((prev) => {
        if (!prev.some((t) => t.ptyId === gone)) return prev;
        const next = prev.filter((t) => t.ptyId !== gone);
        const cur = useAppStore.getState().activeTerminal[projectId];
        if (cur === gone) setActiveId(next[next.length - 1]?.ptyId ?? null);
        return next;
      });
    } else if (msg.type === 'terminal.status') {
      const s = msg['status'] as { ptyId: string; projectId: string; index: number; label: string };
      if (s.projectId !== projectId || closedRef.current.has(s.ptyId)) return;
      setTabs((prev) => {
        const i = prev.findIndex((t) => t.ptyId === s.ptyId);
        if (i === -1) return [...prev, { ptyId: s.ptyId, index: s.index, label: s.label }].sort((a, b) => a.index - b.index);
        if (prev[i]!.label === s.label) return prev;
        const next = [...prev];
        next[i] = { ...prev[i]!, label: s.label };
        return next;
      });
    }
  }), [projectId, setActiveId]);

  // Looking at a finished/waiting terminal marks it as seen
  const activeStatus = activeId ? statuses[activeId] : undefined;
  useEffect(() => {
    if (!activeId || !activeStatus || activeStatus.seen) return;
    const mark = () => {
      if (document.visibilityState === 'visible') {
        api(`/api/terminals/${activeId}/seen`, { method: 'POST' }).catch(() => {});
      }
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [activeId, activeStatus]);

  const closeTab = useCallback((ptyId: string) => {
    closedRef.current.add(ptyId);
    setTabs((prev) => {
      const next = prev.filter((t) => t.ptyId !== ptyId);
      const cur = useAppStore.getState().activeTerminal[projectId];
      if (cur === ptyId) setActiveId(next[next.length - 1]?.ptyId ?? null);
      return next;
    });
    api(`/api/terminals/${ptyId}`, { method: 'DELETE' }).catch(() => {});
  }, [projectId, setActiveId]);

  const switchAccount = useCallback(async (tab: Tab, account: Account) => {
    setMenu(null);
    if (!window.confirm(`"${tab.label}" 터미널을 닫고, 같은 세션을 "${account.name}" 계정으로 이어서 엽니다.\n진행 중인 작업이 있으면 중단됩니다. 계속할까요?`)) return;
    setError(null);
    setCreating(true);
    try {
      const result = await api<Tab>(`/api/terminals/${tab.ptyId}/switch-account`, {
        method: 'POST',
        body: JSON.stringify({ accountId: account.id, cols: 120, rows: 30 }),
      });
      setTabs((prev) => (prev.some((t) => t.ptyId === result.ptyId) ? prev : [...prev, result]));
      setActiveId(result.ptyId);
    } catch (err) {
      setError(`계정 전환 실패: ${errorText(err)}`);
    } finally {
      setCreating(false);
    }
  }, [setActiveId]);

  const startRename = useCallback((tab: Tab) => {
    setRenaming(tab.ptyId);
    setRenameValue(tab.label);
  }, []);

  const commitRename = useCallback((ptyId: string) => {
    const trimmed = renameValue.trim();
    if (trimmed) {
      setTabs((prev) => prev.map((t) => (t.ptyId === ptyId ? { ...t, label: trimmed } : t)));
      api(`/api/terminals/${ptyId}`, { method: 'PATCH', body: JSON.stringify({ label: trimmed }) }).catch(() => {});
    }
    setRenaming(null);
  }, [renameValue]);

  return (
    <div className="flex flex-col h-full bg-[var(--term-bg)]">
      <div className="flex items-center h-10 shrink-0 bg-zinc-800 border-b border-zinc-700 overflow-x-auto" role="tablist" aria-label="터미널">
        <div className="flex items-center min-w-0 overflow-x-auto no-scrollbar">
          {tabs.map((tab) => {
            const isActive = tab.ptyId === activeId;
            const isRenaming = renaming === tab.ptyId;
            const st = statuses[tab.ptyId] ?? null;
            return (
              <div
                key={tab.ptyId}
                role="tab"
                aria-selected={isActive}
                data-testid={`terminal-tab-${tab.index}`}
                data-state={st?.state ?? 'unknown'}
                tabIndex={0}
                className={`group flex items-center gap-2 h-10 px-3.5 cursor-pointer border-r border-zinc-700/50 transition-colors select-none
                  ${isActive ? 'bg-[var(--term-bg)] text-[var(--term-fg)]' : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'}`}
                onClick={() => setActiveId(tab.ptyId)}
                onContextMenu={(e) => { e.preventDefault(); setActiveId(tab.ptyId); setMenu({ tab, x: e.clientX, y: e.clientY }); }}
                onKeyDown={(e) => { if (e.key === 'Enter') setActiveId(tab.ptyId); }}
                title={st ? stateLabel(st) : undefined}
              >
                <span className={`w-2 h-2 rounded-full shrink-0 box-border ${dotClass(st)}`} />
                {isRenaming ? (
                  <form onSubmit={(e) => { e.preventDefault(); commitRename(tab.ptyId); }} onClick={(e) => e.stopPropagation()}>
                    <input
                      autoFocus
                      aria-label="터미널 이름"
                      value={renameValue}
                      maxLength={50}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => commitRename(tab.ptyId)}
                      onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null); }}
                      className="w-28 h-6 px-1.5 rounded text-[14px] bg-zinc-900 border border-zinc-500 text-zinc-100 outline-none font-medium"
                    />
                  </form>
                ) : (
                  <span className="text-[14px] font-medium whitespace-nowrap" onDoubleClick={(e) => { e.stopPropagation(); startRename(tab); }} title="더블클릭해서 이름 바꾸기">
                    {tab.label}
                  </span>
                )}
                <button
                  aria-label={`${tab.label} 닫기`}
                  onClick={(e) => { e.stopPropagation(); closeTab(tab.ptyId); }}
                  className="w-5 h-5 flex items-center justify-center rounded opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-zinc-600 text-zinc-400 hover:text-zinc-100 transition-all text-[15px] leading-none"
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>

        {accounts.length <= 1 ? (
          <button
            onClick={() => void createTab()}
            disabled={creating}
            aria-label="새 터미널"
            className="flex items-center justify-center w-10 h-10 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700 transition-colors shrink-0 disabled:opacity-40"
            title="새 터미널"
          >
            <span className="text-[22px] leading-none font-light">+</span>
          </button>
        ) : (
          <AccountPickerButton accounts={accounts} disabled={creating} onCreate={(id) => void createTab({ accountId: id })} />
        )}

        <div className="ml-auto flex items-center gap-2 pr-2 md:pr-4 shrink-0">
          <button onClick={() => setShowResume(true)} className="btn btn-sm text-zinc-400 hover:text-zinc-100">
            <span aria-hidden="true" className="md:hidden text-[16px] leading-none">↺</span>
            <span className="sr-only md:not-sr-only">이전 세션 재개</span>
          </button>
          <span className="flex items-center gap-1.5" title={wsReady ? '서버 연결됨' : '서버 연결 끊김'}>
            <span className={`w-2 h-2 rounded-full ${wsReady ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
            <span className="hidden md:inline text-[13px] text-zinc-400 whitespace-nowrap">서버</span>
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" className="px-4 py-2 text-[14px] bg-red-950/60 border-b border-red-900 text-red-200 flex items-center gap-3">
          <span className="flex-1 min-w-0 break-words">터미널을 열 수 없습니다: {error}</span>
          <button onClick={() => setError(null)} className="-mr-1.5 btn btn-sm btn-icon text-red-300 hover:text-white text-[17px]" aria-label="오류 닫기">×</button>
        </div>
      )}

      <div className="flex-1 overflow-hidden relative">
        {loaded && tabs.length === 0 && !creating && (
          <div className="flex flex-col items-center justify-center h-full gap-3">
            <span className="text-[14px] text-zinc-400">열린 터미널이 없습니다</span>
            <div className="flex gap-2">
              <button onClick={() => void createTab()} className="btn bg-zinc-700 hover:bg-zinc-600 text-zinc-100">새 터미널</button>
              <button onClick={() => setShowResume(true)} className="btn border border-zinc-700 hover:bg-zinc-800 text-zinc-300">이전 세션 재개</button>
            </div>
          </div>
        )}
        {(!loaded || (creating && tabs.length === 0)) && (
          <div className="flex items-center justify-center h-full">
            <span className="text-[14px] text-zinc-500">터미널 여는 중…</span>
          </div>
        )}
        {tabs.map((tab) => (
          <div key={tab.ptyId} className="absolute inset-0" style={{ visibility: tab.ptyId === activeId ? 'visible' : 'hidden' }}>
            <Terminal ptyId={tab.ptyId} projectId={projectId} visible={tab.ptyId === activeId} />
          </div>
        ))}
      </div>

      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div role="menu" aria-label="터미널 탭 메뉴" className="fixed z-50 bg-zinc-800 border border-zinc-700 rounded-lg shadow-2xl py-1 min-w-[220px]" style={{ top: menu.y, left: menu.x }}>
            <button role="menuitem" onClick={() => { const t = menu.tab; setMenu(null); startRename(t); }} className="w-full text-left px-3 py-2 text-[14px] text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100">이름 바꾸기</button>
            <div className="px-3 pt-2 pb-1 text-[12px] font-medium text-zinc-400">다른 계정으로 이어서 하기</div>
            {accounts.length <= 1 && <div className="px-3 py-2 text-[13px] text-zinc-400">등록된 다른 계정이 없습니다</div>}
            {accounts.length > 1 && accounts.map((a) => (
              <button
                key={a.id}
                role="menuitem"
                onClick={() => void switchAccount(menu.tab, a)}
                className="w-full text-left px-3 py-2 text-[14px] text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100 flex items-center gap-2"
              >
                <span className="flex-1 truncate">{a.name}</span>
                <span className={`badge ${a.authType === 'login' ? 'text-green-400 bg-green-900/30' : 'text-blue-400 bg-blue-900/30'}`}>
                  {a.authType === 'login' ? '로그인' : 'API'}
                </span>
              </button>
            ))}
            <div className="my-1 border-t border-zinc-700" />
            <button role="menuitem" onClick={() => { const t = menu.tab; setMenu(null); closeTab(t.ptyId); }} className="w-full text-left px-3 py-2 text-[14px] text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100">닫기</button>
          </div>
        </>
      )}

      {showResume && (
        <ResumeDialog
          projectId={projectId}
          onClose={() => setShowResume(false)}
          onResume={(sessionId) => { setShowResume(false); void createTab({ resumeSessionId: sessionId }); }}
          onFocus={(ptyId) => { setShowResume(false); setActiveId(ptyId); }}
        />
      )}
    </div>
  );
}

function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const j = JSON.parse(raw) as { error?: string };
    return j.error ?? raw;
  } catch {
    return raw;
  }
}

function AccountPickerButton({ accounts, disabled, onCreate }: { accounts: Account[]; disabled: boolean; onCreate: (accountId: string) => void }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  function handleClick() {
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setPos({ top: rect.bottom + 4, left: rect.left });
    }
    setOpen((v) => !v);
  }

  return (
    <>
      <button
        ref={btnRef}
        onClick={handleClick}
        disabled={disabled}
        aria-label="새 터미널 (계정 선택)"
        aria-haspopup="menu"
        className="flex items-center justify-center w-10 h-10 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700 transition-colors shrink-0 disabled:opacity-40"
        title="새 터미널"
      >
        <span className="text-[22px] leading-none font-light">+</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div role="menu" className="fixed z-50 bg-zinc-800 border border-zinc-700 rounded-lg shadow-2xl py-1 min-w-[200px]" style={{ top: pos.top, left: pos.left }}>
            {accounts.map((a) => (
              <button
                key={a.id}
                role="menuitem"
                onClick={() => { setOpen(false); onCreate(a.id); }}
                className="w-full text-left px-3 py-2 text-[14px] text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100 transition-colors flex items-center gap-2"
              >
                <span className="flex-1 truncate">{a.name}</span>
                {a.isDefault && <span className="badge text-violet-400 bg-violet-900/30">기본</span>}
                <span className={`badge ${a.authType === 'login' ? 'text-green-400 bg-green-900/30' : 'text-blue-400 bg-blue-900/30'}`}>
                  {a.authType === 'login' ? '로그인' : 'API'}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

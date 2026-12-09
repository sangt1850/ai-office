import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client';
import { btnPlain, btnPrimary, errCode, errText, inputCls, post } from './common';
import { SkeletonLines, SkeletonRegion } from '../Skeleton';
import { q, type ActionResult, type BranchList, type LocalBranch, type RemoteBranch, type RepoState } from './types';

type Form =
  | { kind: 'new'; from: string | null; name: string }
  | { kind: 'rename'; branch: string; name: string }
  | { kind: 'upstream'; branch: string; value: string };

export interface BranchActions { pull: () => void; commit: () => void; push: () => void }

/**
 * IntelliJ-style branch popup: quick actions (when given), recent, local (grouped by folder) and remote branches;
 * switch, create, rename, delete, tracking target.
 */
export function BranchPopup({ repo, onClose, onChanged, actions, align = 'left', toggle = 'panel', anchor }: {
  repo: RepoState; onClose: () => void; onChanged: (r: ActionResult) => void; actions?: BranchActions; align?: 'left' | 'right';
  /** data-branch-toggle value of the button that opens this popup. */
  toggle?: string;
  /** Open under this element, outside any scrolling/clipping parent (rendered into body, fixed). */
  anchor?: HTMLElement | null;
}) {
  const [list, setList] = useState<BranchList | null>(null);
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const [form, setForm] = useState<Form | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try { setList(await api<BranchList>(`/api/ops/git/branches?path=${q(repo.path)}`)); setErr(null); } catch (e) { setErr(errText(e)); }
  }, [repo.path]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Element;
      // The button that opened the popup toggles it itself; closing here too would reopen it on click.
      if (ref.current && !ref.current.contains(t) && !t.closest?.(`[data-branch-toggle="${toggle}"]`)) onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key); };
  }, [onClose, toggle]);

  const run = async (fn: () => Promise<ActionResult>, closeAfter: boolean) => {
    setBusy(true); setErr(null);
    try {
      const r = await fn();
      onChanged(r);
      if (closeAfter) { onClose(); return; }
      setForm(null); setMenu(null);
      await load();
    } catch (e) { setErr(errText(e)); }
    finally { setBusy(false); }
  };

  const checkout = (name: string, remote: boolean) => run(() => post('/api/ops/git/checkout', { path: repo.path, name, remote }), true);
  const del = async (b: LocalBranch) => {
    if (!window.confirm(`브랜치 "${b.name}"을(를) 삭제할까요?`)) return;
    setBusy(true); setErr(null);
    try {
      const r = await post<ActionResult>('/api/ops/git/branch/delete', { path: repo.path, name: b.name, force: false });
      onChanged(r); setMenu(null); await load();
    } catch (e) {
      if (errCode(e) === 'not-merged' && window.confirm(`"${b.name}"에는 아직 합쳐지지 않은 커밋이 있습니다. 그래도 삭제할까요?`)) {
        try { const r = await post<ActionResult>('/api/ops/git/branch/delete', { path: repo.path, name: b.name, force: true }); onChanged(r); setMenu(null); await load(); }
        catch (e2) { setErr(errText(e2)); }
      } else setErr(errText(e));
    } finally { setBusy(false); }
  };
  const delRemote = (b: RemoteBranch) => {
    if (!window.confirm(`원격 브랜치 "${b.name}"을(를) 서버에서 삭제할까요? 되돌릴 수 없습니다.`)) return Promise.resolve();
    return run(() => post('/api/ops/git/branch/delete-remote', { path: repo.path, name: b.name }), false);
  };

  const submit = () => {
    if (!form) return;
    if (form.kind === 'new') return run(() => post('/api/ops/git/branch/create', { path: repo.path, name: form.name.trim(), from: form.from ?? undefined, checkout: true }), true);
    if (form.kind === 'rename') return run(() => post('/api/ops/git/branch/rename', { path: repo.path, name: form.branch, newName: form.name.trim() }), false);
    return run(() => post('/api/ops/git/branch/upstream', { path: repo.path, name: form.branch, upstream: form.value.trim() || null }), false);
  };

  const f = filter.trim().toLowerCase();
  const local = (list?.local ?? []).filter((b) => b.name.toLowerCase().includes(f));
  const remote = (list?.remote ?? []).filter((b) => b.name.toLowerCase().includes(f));
  const recent = f ? [] : (list?.recent ?? []).map((n) => list?.local.find((b) => b.name === n)).filter((b): b is LocalBranch => !!b);

  const localRow = (b: LocalBranch, key: string, label = b.name, indent = false) => (
    <Row key={key} testId={`branch-${key}`} active={b.current} indent={indent} onClick={() => { if (!b.current && !busy) void checkout(b.name, false); }}
      menuOpen={menu === key} onMenu={() => setMenu(menu === key ? null : key)}
      left={<><span className={b.current ? 'text-emerald-300' : 'text-zinc-400'}>{b.current ? '●' : '⎇'}</span><span className="truncate text-zinc-100" title={b.name}>{label}</span></>}
      right={<>{b.upstream && <span className="text-zinc-400 truncate max-w-[110px]" title={`추적: ${b.upstream}`}>{b.gone ? '(원격 삭제됨)' : b.upstream}</span>}
        {(b.ahead > 0 || b.behind > 0) && <span className="text-zinc-400">{b.ahead > 0 ? `↑${b.ahead}` : ''}{b.behind > 0 ? ` ↓${b.behind}` : ''}</span>}</>}
      menu={<>
        {!b.current && <Item onClick={() => void checkout(b.name, false)}>체크아웃</Item>}
        <Item onClick={() => setForm({ kind: 'new', from: b.name, name: '' })}>이 브랜치에서 새 브랜치</Item>
        <Item onClick={() => setForm({ kind: 'rename', branch: b.name, name: b.name })}>이름 변경</Item>
        <Item onClick={() => setForm({ kind: 'upstream', branch: b.name, value: b.upstream ?? '' })}>추적 대상 변경</Item>
        {!b.current && <Item danger onClick={() => void del(b)}>삭제</Item>}
      </>} />
  );

  // Local branches: "hotfix/x" and "hotfix/y" sit under a "hotfix" folder (flat while searching).
  const localNodes: React.ReactNode[] = [];
  if (f) local.forEach((b) => localNodes.push(localRow(b, `local-${b.name}`)));
  else {
    const folders = new Map<string, LocalBranch[]>();
    for (const b of local) {
      const i = b.name.indexOf('/');
      if (i > 0) folders.set(b.name.slice(0, i), [...(folders.get(b.name.slice(0, i)) ?? []), b]);
    }
    const shown = new Set<string>();
    for (const b of local) {
      const i = b.name.indexOf('/');
      if (i <= 0) { localNodes.push(localRow(b, `local-${b.name}`)); continue; }
      const dir = b.name.slice(0, i);
      if (shown.has(dir)) continue;
      shown.add(dir);
      const open = !closed.has(dir);
      localNodes.push(
        <button key={`dir-${dir}`} data-testid={`branch-folder-${dir}`} aria-expanded={open}
          onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(dir)) n.delete(dir); else n.add(dir); return n; })}
          className="flex w-full items-center gap-2 px-3 h-8 text-left hover:bg-zinc-900 text-zinc-300">
          <svg viewBox="0 0 16 16" aria-hidden className={`w-3 h-3 text-zinc-500 transition-transform ${open ? 'rotate-90' : ''}`}><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <svg viewBox="0 0 16 16" aria-hidden className="w-4 h-4 text-zinc-400"><path d="M1.75 4.25c0-.55.45-1 1-1h3.4l1.5 1.6h5.6c.55 0 1 .45 1 1v6.9c0 .55-.45 1-1 1H2.75c-.55 0-1-.45-1-1z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg><span className="truncate">{dir}</span>
          <span className="ml-auto text-[12px] text-zinc-500">{folders.get(dir)!.length}</span>
        </button>,
      );
      if (open) for (const c of folders.get(dir)!) localNodes.push(localRow(c, `local-${c.name}`, c.name.slice(i + 1), true));
    }
  }

  const act = (fn: () => void) => () => { onClose(); fn(); };

  const rect = anchor?.getBoundingClientRect();
  const fixedStyle = rect
    ? align === 'right'
      ? { top: rect.bottom + 4, right: Math.max(12, window.innerWidth - rect.right) }
      : { top: rect.bottom + 4, left: Math.max(12, rect.left) }
    : undefined;
  const place = rect ? 'fixed z-50' : `absolute ${align === 'right' ? 'right-0' : 'left-0'} top-full mt-1 z-40`;

  const body = (
    <div ref={ref} data-testid="branch-popup" style={fixedStyle} className={`${place} w-[min(400px,calc(100vw-24px))] max-h-[70vh] flex flex-col rounded-lg border border-zinc-700 bg-zinc-950 shadow-xl text-[14px]`}>
      <div className="p-3 border-b border-zinc-800 flex gap-2">
        <input autoFocus aria-label="브랜치 검색" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="브랜치 검색" className={`${inputCls} field-sm flex-1 min-w-0`} />
        <button onClick={() => setForm({ kind: 'new', from: null, name: '' })} className={`${btnPlain} btn-sm`} data-testid="branch-new">＋ 새 브랜치</button>
      </div>
      {form && (
        <div className="p-3 border-b border-zinc-800 flex flex-col gap-2 bg-zinc-900/60" data-testid="branch-form">
          <div className="text-zinc-400 text-[13px]">
            {form.kind === 'new' && `새 브랜치 (${form.from ?? repo.branch ?? 'HEAD'}에서 만들어 바로 전환)`}
            {form.kind === 'rename' && `"${form.branch}" 이름 변경`}
            {form.kind === 'upstream' && `"${form.branch}"의 추적 대상 (예: origin/main, 비우면 해제)`}
          </div>
          <div className="flex gap-2">
            <input autoFocus aria-label="입력" value={form.kind === 'upstream' ? form.value : form.name}
              onChange={(e) => setForm(form.kind === 'upstream' ? { ...form, value: e.target.value } : { ...form, name: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }} className={`${inputCls} field-sm flex-1 min-w-0`} />
            <button disabled={busy || (form.kind !== 'upstream' && !form.name.trim())} onClick={() => void submit()} className={`${btnPrimary} btn-sm`}>확인</button>
            <button onClick={() => setForm(null)} className={`${btnPlain} btn-sm`}>취소</button>
          </div>
        </div>
      )}
      {actions && !form && !f && (
        <div className="py-1 border-b border-zinc-800" data-testid="branch-actions">
          <ActionRow icon="↓" cls="text-sky-300" onClick={act(actions.pull)} testId="branch-action-pull" hint={repo.behind > 0 ? `↓${repo.behind}` : ''}>풀(업데이트)…</ActionRow>
          <ActionRow icon="✓" cls="text-emerald-300" onClick={act(actions.commit)} testId="branch-action-commit"
            hint={repo.staged + repo.unstaged + repo.untracked > 0 ? `변경 ${repo.staged + repo.unstaged + repo.untracked}` : ''}>커밋…</ActionRow>
          <ActionRow icon="↑" cls="text-violet-300" onClick={act(actions.push)} testId="branch-action-push" hint={repo.ahead > 0 ? `↑${repo.ahead}` : ''}>푸시…</ActionRow>
        </div>
      )}
      {err && <div className="px-3 py-2 text-red-300 text-[13px] border-b border-zinc-800" role="alert">{err}</div>}
      <div className="overflow-auto py-1">
        {!list && !err && <SkeletonRegion label="브랜치를 불러오는 중" className="px-3 py-2"><SkeletonLines lines={4} /></SkeletonRegion>}
        {list && (
          <>
            {recent.length > 0 && <>
              <Section title="최근" />
              {recent.map((b) => localRow(b, `recent-${b.name}`))}
            </>}
            <Section title={`로컬 브랜치 (${local.length})`} />
            {localNodes}
            <Section title={`원격 브랜치 (${remote.length})`} />
            {remote.map((b) => (
              <Row key={`r-${b.name}`} testId={`branch-remote-${b.name}`} active={false} onClick={() => { if (!busy) void checkout(b.name, true); }}
                menuOpen={menu === `r-${b.name}`} onMenu={() => setMenu(menu === `r-${b.name}` ? null : `r-${b.name}`)}
                left={<><span className="text-zinc-500">☁</span><span className="truncate text-zinc-200">{b.name}</span></>}
                right={b.tracked ? <span className="text-zinc-400">↔ {b.tracked}</span> : undefined}
                menu={<>
                  <Item onClick={() => void checkout(b.name, true)}>{b.tracked ? '체크아웃' : '체크아웃(로컬 브랜치 만들기)'}</Item>
                  <Item onClick={() => setForm({ kind: 'new', from: b.name, name: b.short })}>이 브랜치에서 새 브랜치</Item>
                  <Item danger onClick={() => void delRemote(b)}>원격에서 삭제</Item>
                </>} />
            ))}
            {local.length + remote.length === 0 && <div className="px-3 py-2 text-zinc-400">일치하는 브랜치가 없습니다.</div>}
          </>
        )}
      </div>
    </div>
  );
  return rect ? createPortal(body, document.body) : body;
}

function Section({ title }: { title: string }) {
  return <div className="px-3 pt-3 pb-1.5 text-[12px] font-medium uppercase tracking-wide text-zinc-400">{title}</div>;
}

function ActionRow({ icon, cls, children, onClick, testId, hint }: { icon: string; cls: string; children: React.ReactNode; onClick: () => void; testId: string; hint: string }) {
  return (
    <button data-testid={testId} onClick={onClick} className="flex w-full items-center gap-2 px-3 h-8 text-left hover:bg-zinc-900 text-zinc-100">
      <span className={`w-4 text-center ${cls}`}>{icon}</span><span>{children}</span>
      {hint && <span className="ml-auto text-[12px] text-zinc-400">{hint}</span>}
    </button>
  );
}

function Row({ left, right, menu, menuOpen, onMenu, onClick, active, testId, indent }: {
  left: React.ReactNode; right?: React.ReactNode; menu: React.ReactNode; menuOpen: boolean; onMenu: () => void; onClick: () => void; active: boolean; testId: string; indent?: boolean;
}) {
  return (
    <div className="relative">
      <div data-testid={testId} onClick={onClick} className={`flex items-center gap-2 ${indent ? 'pl-8' : 'pl-3'} pr-3 h-8 cursor-pointer ${active ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
        {left}
        <span className="ml-auto flex items-center gap-2 text-[13px] shrink-0">{right}</span>
        <button aria-label="브랜치 메뉴" onClick={(e) => { e.stopPropagation(); onMenu(); }} className="-mr-1.5 btn btn-sm btn-icon text-zinc-400 hover:text-zinc-100">⋯</button>
      </div>
      {menuOpen && <div className="mx-3 mb-1 rounded-md border border-zinc-700 bg-zinc-900 py-1" role="menu">{menu}</div>}
    </div>
  );
}

function Item({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return <button role="menuitem" onClick={onClick} className={`block w-full text-left px-3 py-1.5 hover:bg-zinc-800 ${danger ? 'text-red-300' : 'text-zinc-100'}`}>{children}</button>;
}

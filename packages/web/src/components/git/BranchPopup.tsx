import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { btnPlain, btnPrimary, errCode, errText, inputCls, post } from './common';
import { SkeletonLines, SkeletonRegion } from '../Skeleton';
import { q, type ActionResult, type BranchList, type LocalBranch, type RemoteBranch, type RepoState } from './types';

type Form =
  | { kind: 'new'; from: string | null; name: string }
  | { kind: 'rename'; branch: string; name: string }
  | { kind: 'upstream'; branch: string; value: string };

/** IntelliJ-style branch popup: local and remote branches, switch, create, rename, delete, tracking target. */
export function BranchPopup({ repo, onClose, onChanged }: { repo: RepoState; onClose: () => void; onChanged: (r: ActionResult) => void }) {
  const [list, setList] = useState<BranchList | null>(null);
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try { setList(await api<BranchList>(`/api/ops/git/branches?path=${q(repo.path)}`)); setErr(null); } catch (e) { setErr(errText(e)); }
  }, [repo.path]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key); };
  }, [onClose]);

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

  return (
    <div ref={ref} data-testid="branch-popup" className="absolute left-0 top-full mt-1 z-40 w-[400px] max-h-[70vh] flex flex-col rounded-md border border-zinc-700 bg-zinc-950 shadow-xl text-[13px]">
      <div className="p-2 border-b border-zinc-800 flex gap-2">
        <input autoFocus aria-label="브랜치 검색" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="브랜치 검색" className={`${inputCls} flex-1`} />
        <button onClick={() => setForm({ kind: 'new', from: null, name: '' })} className={btnPlain} data-testid="branch-new">＋ 새 브랜치</button>
      </div>
      {form && (
        <div className="p-2 border-b border-zinc-800 flex flex-col gap-1.5 bg-zinc-900/60" data-testid="branch-form">
          <div className="text-zinc-400 text-[12px]">
            {form.kind === 'new' && `새 브랜치 (${form.from ?? repo.branch ?? 'HEAD'}에서 만들어 바로 전환)`}
            {form.kind === 'rename' && `"${form.branch}" 이름 변경`}
            {form.kind === 'upstream' && `"${form.branch}"의 추적 대상 (예: origin/main, 비우면 해제)`}
          </div>
          <div className="flex gap-2">
            <input autoFocus aria-label="입력" value={form.kind === 'upstream' ? form.value : form.name}
              onChange={(e) => setForm(form.kind === 'upstream' ? { ...form, value: e.target.value } : { ...form, name: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }} className={`${inputCls} flex-1`} />
            <button disabled={busy || (form.kind !== 'upstream' && !form.name.trim())} onClick={() => void submit()} className={btnPrimary}>확인</button>
            <button onClick={() => setForm(null)} className={btnPlain}>취소</button>
          </div>
        </div>
      )}
      {err && <div className="px-3 py-2 text-red-300 text-[12px] border-b border-zinc-800" role="alert">{err}</div>}
      <div className="overflow-auto py-1">
        {!list && !err && <SkeletonRegion label="브랜치를 불러오는 중" className="px-3 py-2"><SkeletonLines lines={4} /></SkeletonRegion>}
        {list && (
          <>
            <Section title={`로컬 브랜치 (${local.length})`} />
            {local.map((b) => (
              <Row key={`l-${b.name}`} testId={`branch-local-${b.name}`} active={b.current} onClick={() => { if (!b.current && !busy) void checkout(b.name, false); }}
                menuOpen={menu === `l-${b.name}`} onMenu={() => setMenu(menu === `l-${b.name}` ? null : `l-${b.name}`)}
                left={<><span className={b.current ? 'text-emerald-300' : 'text-zinc-500'}>{b.current ? '●' : '⎇'}</span><span className="truncate text-zinc-100">{b.name}</span></>}
                right={<>{b.upstream && <span className="text-zinc-500 truncate max-w-[110px]" title={`추적: ${b.upstream}`}>{b.gone ? '(원격 삭제됨)' : b.upstream}</span>}
                  {(b.ahead > 0 || b.behind > 0) && <span className="text-zinc-400">{b.ahead > 0 ? `↑${b.ahead}` : ''}{b.behind > 0 ? ` ↓${b.behind}` : ''}</span>}</>}
                menu={<>
                  {!b.current && <Item onClick={() => void checkout(b.name, false)}>체크아웃</Item>}
                  <Item onClick={() => setForm({ kind: 'new', from: b.name, name: '' })}>이 브랜치에서 새 브랜치</Item>
                  <Item onClick={() => setForm({ kind: 'rename', branch: b.name, name: b.name })}>이름 변경</Item>
                  <Item onClick={() => setForm({ kind: 'upstream', branch: b.name, value: b.upstream ?? '' })}>추적 대상 변경</Item>
                  {!b.current && <Item danger onClick={() => void del(b)}>삭제</Item>}
                </>} />
            ))}
            <Section title={`원격 브랜치 (${remote.length})`} />
            {remote.map((b) => (
              <Row key={`r-${b.name}`} testId={`branch-remote-${b.name}`} active={false} onClick={() => { if (!busy) void checkout(b.name, true); }}
                menuOpen={menu === `r-${b.name}`} onMenu={() => setMenu(menu === `r-${b.name}` ? null : `r-${b.name}`)}
                left={<><span className="text-zinc-600">☁</span><span className="truncate text-zinc-200">{b.name}</span></>}
                right={b.tracked ? <span className="text-zinc-500">↔ {b.tracked}</span> : undefined}
                menu={<>
                  <Item onClick={() => void checkout(b.name, true)}>{b.tracked ? '체크아웃' : '체크아웃(로컬 브랜치 만들기)'}</Item>
                  <Item onClick={() => setForm({ kind: 'new', from: b.name, name: b.short })}>이 브랜치에서 새 브랜치</Item>
                  <Item danger onClick={() => void delRemote(b)}>원격에서 삭제</Item>
                </>} />
            ))}
            {local.length + remote.length === 0 && <div className="px-3 py-2 text-zinc-500">일치하는 브랜치가 없습니다.</div>}
          </>
        )}
      </div>
    </div>
  );
}

function Section({ title }: { title: string }) {
  return <div className="px-3 pt-2 pb-1 text-[11px] uppercase tracking-wide text-zinc-500">{title}</div>;
}

function Row({ left, right, menu, menuOpen, onMenu, onClick, active, testId }: {
  left: React.ReactNode; right?: React.ReactNode; menu: React.ReactNode; menuOpen: boolean; onMenu: () => void; onClick: () => void; active: boolean; testId: string;
}) {
  return (
    <div className="relative">
      <div data-testid={testId} onClick={onClick} className={`flex items-center gap-2 px-3 py-1 cursor-pointer ${active ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
        {left}
        <span className="ml-auto flex items-center gap-2 text-[12px] shrink-0">{right}</span>
        <button aria-label="브랜치 메뉴" onClick={(e) => { e.stopPropagation(); onMenu(); }} className="px-1 text-zinc-400 hover:text-zinc-100">⋯</button>
      </div>
      {menuOpen && <div className="mx-3 mb-1 rounded border border-zinc-700 bg-zinc-900 py-1" role="menu">{menu}</div>}
    </div>
  );
}

function Item({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return <button role="menuitem" onClick={onClick} className={`block w-full text-left px-3 py-1 hover:bg-zinc-800 ${danger ? 'text-red-300' : 'text-zinc-100'}`}>{children}</button>;
}

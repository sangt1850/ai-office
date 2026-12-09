import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { CommitBrowser } from './CommitBrowser';
import { Dialog, btnPlain, btnPrimary, errCode, errText, inputCls, post } from './common';
import { q, type ActionResult, type BranchList, type PullPreview, type RepoState } from './types';

type Mode = 'merge' | 'rebase' | 'ff-only';

/** IntelliJ-style pull dialog: which remote branch comes in, as merge or rebase, and what it brings. */
export function PullDialog({ repo, onClose, onDone, onConflict }: { repo: RepoState; onClose: () => void; onDone: (r: ActionResult) => void; onConflict: (msg: string) => void }) {
  const [remote, setRemote] = useState<string | undefined>(undefined);
  const [branch, setBranch] = useState<string | undefined>(undefined);
  const [branchInput, setBranchInput] = useState('');
  const [mode, setMode] = useState<Mode>('merge');
  const [preview, setPreview] = useState<PullPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [remoteBranches, setRemoteBranches] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true); setErr(null);
    try {
      const p = await api<PullPreview>(`/api/ops/git/pull-preview?path=${q(repo.path)}${remote ? `&remote=${q(remote)}` : ''}${branch ? `&branch=${q(branch)}` : ''}`);
      setPreview(p);
      setBranchInput((cur) => (branch === undefined || cur === '' ? p.target.branch : cur));
    } catch (e) { setPreview(null); setErr(errText(e)); }
    finally { setLoading(false); }
  }, [repo.path, remote, branch]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<BranchList>(`/api/ops/git/branches?path=${q(repo.path)}`).then((b) => setRemoteBranches(b.remote.map((x) => x.name))).catch(() => undefined);
  }, [repo.path]);

  const t = preview?.target;
  const diverged = !!preview && preview.ahead > 0 && preview.commits.length > 0;
  const nothing = !!preview && preview.commits.length === 0;
  const modeBlocked = mode === 'ff-only' && diverged;
  const canPull = !!preview && !busy && !nothing && !modeBlocked;

  const pull = async () => {
    if (!t) return;
    setBusy(true); setErr(null);
    try {
      onDone(await post<ActionResult>('/api/ops/git/pull', { path: repo.path, remote: t.remote, branch: t.branch, mode }));
    } catch (e) {
      if (errCode(e) === 'conflict') { onConflict(errText(e)); return; }
      setErr(errText(e)); setBusy(false);
    }
  };

  return (
    <Dialog title={`풀 — ${repo.rel || '(루트)'}`} onClose={onClose} testId="pull-dialog">
      <div className="px-4 md:px-6 py-3 border-b border-zinc-800 flex flex-wrap items-center gap-2 text-[14px]">
        {preview && (
          <>
            <select aria-label="받을 원격" value={t?.remote ?? ''} onChange={(e) => { setRemote(e.target.value); setBranch(undefined); setBranchInput(''); }} className={inputCls}>
              {preview.remotes.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <span className="text-zinc-400">/</span>
            <input aria-label="받을 원격 브랜치" list="git-pull-branches" value={branchInput} onChange={(e) => setBranchInput(e.target.value)}
              onBlur={() => { if (branchInput && branchInput !== t?.branch) setBranch(branchInput); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && branchInput) setBranch(branchInput); }} className={`${inputCls} flex-1 min-w-[10rem] md:flex-none md:min-w-0 md:w-52`} />
            <datalist id="git-pull-branches">
              {remoteBranches.filter((n) => n.startsWith(`${t?.remote ?? ''}/`)).map((n) => <option key={n} value={n.slice((t?.remote.length ?? 0) + 1)} />)}
            </datalist>
            <span className="text-zinc-400">→</span>
            <span className="inline-flex items-center h-8 px-2.5 rounded-md bg-zinc-800 text-zinc-100">⎇ {preview.current ?? '(detached)'}</span>
          </>
        )}
        <span className="ml-auto text-zinc-400">{loading ? '불러오는 중…' : preview ? `받을 커밋 ${preview.commits.length}개` : ''}</span>
      </div>
      <div className="px-4 md:px-6 py-3 border-b border-zinc-800 flex flex-wrap gap-x-5 gap-y-2 text-[14px]" role="radiogroup" aria-label="가져오는 방식">
        {([['merge', 'merge (합치기)'], ['rebase', 'rebase (내 커밋을 위로 옮기기)'], ['ff-only', 'fast-forward만']] as const).map(([m, label]) => (
          <label key={m} className="flex items-center gap-1.5 text-zinc-200">
            <input type="radio" name="pull-mode" checked={mode === m} onChange={() => setMode(m)} /> {label}
          </label>
        ))}
      </div>
      {preview && preview.dirty > 0 && mode === 'rebase' && <div className="px-4 md:px-6 py-2 text-[14px] text-amber-300">커밋하지 않은 변경이 {preview.dirty}개 있어 rebase는 거부됩니다. 먼저 커밋하세요.</div>}
      {diverged && <div className="px-4 md:px-6 py-2 text-[14px] text-amber-300" data-testid="pull-diverged">내 쪽에도 원격에 없는 커밋이 {preview!.ahead}개 있습니다. {modeBlocked ? 'merge나 rebase를 고르세요.' : '충돌이 날 수 있습니다.'}</div>}
      {err && <div className="px-4 md:px-6 py-2 text-[14px] text-red-300" role="alert">{err}</div>}
      <div className="flex-1 min-h-[240px] md:min-h-[280px] h-[40dvh] md:h-[46vh] overflow-hidden">
        {preview && <CommitBrowser repoPath={repo.path} commits={preview.commits} empty="받을 커밋이 없습니다. 이미 최신입니다." />}
      </div>
      <div className="px-4 md:px-6 py-4 border-t border-zinc-800 flex flex-wrap md:flex-nowrap items-center gap-2">
        <span className="text-[13px] text-zinc-400">충돌이 나면 변경 탭에서 해결하거나 취소할 수 있습니다.</span>
        <div className="ml-auto flex gap-2">
          <button onClick={onClose} className={btnPlain}>취소</button>
          <button onClick={() => void pull()} disabled={!canPull} className={btnPrimary}>{busy ? '받는 중…' : `풀${preview ? ` (${preview.commits.length})` : ''}`}</button>
        </div>
      </div>
    </Dialog>
  );
}

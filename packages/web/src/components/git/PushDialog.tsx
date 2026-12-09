import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { CommitBrowser } from './CommitBrowser';
import { Dialog, btnPlain, btnPrimary, errText, inputCls, post } from './common';
import { q, type ActionResult, type BranchList, type PushPreview, type RepoState } from './types';

/** IntelliJ-style push dialog: where it goes, which commits go, what they change. */
export function PushDialog({ repo, onClose, onDone }: { repo: RepoState; onClose: () => void; onDone: (r: ActionResult) => void }) {
  const [remote, setRemote] = useState<string | undefined>(undefined);
  const [branch, setBranch] = useState<string | undefined>(undefined);
  const [branchInput, setBranchInput] = useState('');
  const [preview, setPreview] = useState<PushPreview | null>(null);
  const [err, setErr] = useState<{ code?: string; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [force, setForce] = useState(false);
  const [setUp, setSetUp] = useState(true);
  const [busy, setBusy] = useState(false);
  const [remoteBranches, setRemoteBranches] = useState<string[]>([]);
  const [newRemote, setNewRemote] = useState({ name: 'origin', url: '' });

  const load = useCallback(async () => {
    setLoading(true); setErr(null);
    try {
      const p = await api<PushPreview>(`/api/ops/git/push-preview?path=${q(repo.path)}${remote ? `&remote=${q(remote)}` : ''}${branch ? `&branch=${q(branch)}` : ''}`);
      setPreview(p);
      setBranchInput((cur) => (branch === undefined || cur === '' ? p.target.branch : cur));
      setSetUp(!p.tracked);
    } catch (e) {
      setPreview(null);
      let code: string | undefined;
      try { code = (JSON.parse(e instanceof Error ? e.message : '') as { code?: string }).code; } catch { /* plain */ }
      setErr({ code, text: errText(e) });
    } finally { setLoading(false); }
  }, [repo.path, remote, branch]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<BranchList>(`/api/ops/git/branches?path=${q(repo.path)}`).then((b) => setRemoteBranches(b.remote.map((x) => x.name))).catch(() => undefined);
  }, [repo.path]);

  const addRemote = async () => {
    try {
      await post('/api/ops/git/remote/add', { path: repo.path, ...newRemote });
      setRemote(newRemote.name);
    } catch (e) { setErr({ text: errText(e) }); }
  };

  const t = preview?.target;
  const nothing = !!preview && preview.commits.length === 0 && t?.exists;
  const rejected = !!preview && preview.behind > 0;
  const canPush = !!preview && !busy && !nothing && (!rejected || force);

  const push = async () => {
    if (!preview || !t) return;
    if (force && !window.confirm(`강제 푸시합니다 (--force-with-lease).\n${t.remote}/${t.branch}의 커밋 ${preview.behind}개가 사라질 수 있습니다. 계속할까요?`)) return;
    setBusy(true); setErr(null);
    try {
      const r = await post<ActionResult>('/api/ops/git/push', { path: repo.path, remote: t.remote, branch: t.branch, setUpstream: setUp, force });
      onDone(r);
    } catch (e) { setErr({ text: errText(e) }); setBusy(false); }
  };

  const remotesNow = preview?.remotes ?? [];
  const noRemote = err?.code === 'no-remote';

  return (
    <Dialog title={`푸시 — ${repo.rel || '(루트)'}`} onClose={onClose} testId="push-dialog">
      <div className="px-4 md:px-6 py-3 border-b border-zinc-800 flex flex-wrap items-center gap-2 text-[14px]">
        <span className="inline-flex items-center h-8 px-2.5 rounded-md bg-zinc-800 text-zinc-100">⎇ {preview?.current ?? repo.branch ?? '(detached)'}</span>
        <span className="text-zinc-400">→</span>
        {remotesNow.length > 0 && (
          <>
            <select aria-label="푸시할 원격" value={t?.remote ?? ''} onChange={(e) => { setRemote(e.target.value); setBranch(undefined); setBranchInput(''); }} className={inputCls}>
              {remotesNow.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <span className="text-zinc-400">/</span>
            <input aria-label="푸시할 원격 브랜치" list="git-push-branches" value={branchInput} onChange={(e) => setBranchInput(e.target.value)}
              onBlur={() => { if (branchInput && branchInput !== t?.branch) setBranch(branchInput); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && branchInput) setBranch(branchInput); }} className={`${inputCls} flex-1 min-w-[10rem] md:flex-none md:min-w-0 md:w-52`} />
            <datalist id="git-push-branches">
              {remoteBranches.filter((n) => n.startsWith(`${t?.remote ?? ''}/`)).map((n) => <option key={n} value={n.slice((t?.remote.length ?? 0) + 1)} />)}
            </datalist>
          </>
        )}
        {t && !t.exists && <span className="text-amber-300" data-testid="push-new-branch">원격에 아직 없는 브랜치 — 새로 만들어집니다</span>}
        {preview && <span className="ml-auto text-zinc-400">{loading ? '불러오는 중…' : `커밋 ${preview.commits.length}개`}</span>}
      </div>

      {noRemote && (
        <div className="px-4 md:px-6 py-3 border-b border-zinc-800 text-[14px] flex flex-wrap items-center gap-2" data-testid="push-add-remote">
          <span className="text-zinc-300">이 저장소에는 원격이 없습니다. 원격 주소를 추가하세요.</span>
          <input aria-label="원격 이름" value={newRemote.name} onChange={(e) => setNewRemote({ ...newRemote, name: e.target.value })} className={`${inputCls} w-24`} />
          <input aria-label="원격 주소" value={newRemote.url} onChange={(e) => setNewRemote({ ...newRemote, url: e.target.value })} placeholder="https://github.com/owner/repo.git" className={`${inputCls} flex-1 min-w-0 md:min-w-64`} />
          <button onClick={() => void addRemote()} disabled={!newRemote.name || !newRemote.url} className={btnPrimary}>원격 추가</button>
        </div>
      )}

      {rejected && (
        <div className="px-4 md:px-6 py-2 border-b border-zinc-800 text-[14px] text-amber-300" data-testid="push-behind">
          원격에 내 쪽에 없는 커밋이 {preview!.behind}개 있어 일반 푸시는 거부됩니다. 먼저 풀을 하세요.
        </div>
      )}
      {err && !noRemote && <div className="px-4 md:px-6 py-2 text-[14px] text-red-300" role="alert">{err.text}</div>}

      <div className="flex-1 min-h-[240px] md:min-h-[280px] h-[40dvh] md:h-[46vh] overflow-hidden">
        {preview && <CommitBrowser repoPath={repo.path} commits={preview.commits} empty={t?.exists ? '푸시할 커밋이 없습니다. 이미 원격과 같습니다.' : '이 브랜치에 푸시할 커밋이 없습니다.'} />}
      </div>

      <div className="px-4 md:px-6 py-4 border-t border-zinc-800 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px]">
        <label className="flex items-center gap-1.5 text-zinc-300">
          <input type="checkbox" checked={setUp} onChange={(e) => setSetUp(e.target.checked)} disabled={preview?.tracked} />
          이 브랜치의 추적 대상으로 설정 (앞으로 풀·푸시 기본 대상)
        </label>
        {rejected && (
          <label className="flex items-center gap-1.5 text-red-300">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
            강제 푸시 (--force-with-lease)
          </label>
        )}
        <div className="ml-auto flex gap-2">
          <button onClick={onClose} className={btnPlain}>취소</button>
          <button onClick={() => void push()} disabled={!canPush} className={btnPrimary}>{busy ? '푸시 중…' : `푸시${preview ? ` (${preview.commits.length})` : ''}`}</button>
        </div>
      </div>
    </Dialog>
  );
}

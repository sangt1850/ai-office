import { useState, useEffect } from 'react';
import { api } from '../api/client';
import type { Project, Account } from '@ai-office/shared';
import { FolderBrowser } from './FolderBrowser';
import { DiffDialog } from './DiffDialog';

interface ScanCandidate {
  name: string;
  path: string;
  kind: string;
  stack: string | null;
}

interface Inspection {
  path: string;
  name: string;
  exists: boolean;
  isGit: boolean;
  hasRemote: boolean;
  authorCount: number;
  recommendedMode: 'personal' | 'team';
  reason: string;
  hasClaudeMd: boolean;
  hasClaudeDir: boolean;
}

interface Props {
  onCreated: (project: Project, opts?: { bootstrap?: boolean }) => void;
  onCancel?: () => void;
}

export function ProjectSetup({ onCreated, onCancel }: Props) {
  const [projectName, setProjectName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [rootPath, setRootPath] = useState('');
  const [inspect, setInspect] = useState<Inspection | null>(null);
  const [candidates, setCandidates] = useState<ScanCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'personal' | 'team'>('personal');
  const [modeTouched, setModeTouched] = useState(false);
  const [statusHook, setStatusHook] = useState(true);
  const [preview, setPreview] = useState<{ file: string; before: string; after: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showBrowser, setShowBrowser] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  useEffect(() => {
    api<Account[]>('/api/accounts').then((data) => {
      setAccounts(data);
      const def = data.find((a) => a.isDefault) ?? (data.length === 1 ? data[0] : undefined);
      if (def) setSelectedAccountId(def.id);
    }).catch(() => {});
  }, []);

  // Inspect + scan the folder whenever the path settles
  useEffect(() => {
    const p = rootPath.trim();
    if (!p) { setInspect(null); setCandidates([]); return; }
    const t = setTimeout(() => {
      api<Inspection>(`/api/fs/inspect?path=${encodeURIComponent(p)}`).then((r) => {
        setInspect(r);
        if (!nameTouched && r.exists) setProjectName(r.name);
        if (!modeTouched) setMode(r.recommendedMode);
        if (r.exists) {
          api<{ candidates: ScanCandidate[] }>(`/api/fs/scan?path=${encodeURIComponent(p)}`).then((s) => {
            setCandidates(s.candidates);
            setSelected(new Set(s.candidates.map((c) => c.path)));
          }).catch(() => setCandidates([]));
        } else {
          setCandidates([]);
        }
      }).catch(() => setInspect(null));
    }, 350);
    return () => clearTimeout(t);
  }, [rootPath, nameTouched, modeTouched]);

  async function openPreview() {
    try {
      setPreview(await api(`/api/status-hook/preview?rootPath=${encodeURIComponent(rootPath.trim())}`));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function handleCreate(bootstrap = false) {
    if (!projectName.trim() || !rootPath.trim() || !inspect?.exists) return;
    setLoading(true);
    setError(null);
    try {
      const proj = await api<Project>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: projectName.trim(),
          rootPath: rootPath.trim(),
          accountId: selectedAccountId ?? undefined,
          harnessMode: mode,
          statusHook,
        }),
      });
      const units = candidates.filter((c) => selected.has(c.path)).map((c) => ({ name: c.name, path: c.path, kind: c.kind, stack: c.stack }));
      if (units.length > 0) {
        await api(`/api/projects/${proj.id}/units`, { method: 'PUT', body: JSON.stringify({ units }) });
      }
      onCreated(proj, { bootstrap });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }

  const canSubmit = !!projectName.trim() && !!inspect?.exists && !loading;

  return (
    <div className="min-h-screen overflow-y-auto bg-zinc-900 flex justify-center px-4 py-10">
      <div className="w-full max-w-[760px] space-y-5">
        <div>
          <h1 className="text-[22px] font-semibold text-zinc-100">프로젝트 등록</h1>
          <p className="text-[13px] text-zinc-400 mt-1">폴더만 고르면 됩니다. 하위 앱은 자동으로 찾고, 상태 보고 훅은 동의를 받은 뒤 개인 설정에만 설치합니다.</p>
        </div>

        <section aria-labelledby="s1" className="bg-zinc-800/60 border border-zinc-700 rounded-xl p-5 space-y-3">
          <h2 id="s1" className="text-[15px] font-semibold text-zinc-100">1. 폴더</h2>
          <div className="flex gap-2">
            <input
              aria-label="프로젝트 경로"
              value={rootPath}
              onChange={(e) => setRootPath(e.target.value)}
              placeholder="C:/work/my-project"
              className="flex-1 min-w-0 px-3 py-2.5 rounded-lg bg-zinc-950 border border-zinc-700 text-[13px] text-zinc-100 font-mono outline-none focus:border-zinc-500"
            />
            <button onClick={() => setShowBrowser(true)} className="px-4 py-2 rounded-lg bg-zinc-700 hover:bg-zinc-600 text-[13px] text-zinc-100 shrink-0">폴더 찾아보기</button>
          </div>
          {rootPath.trim() && inspect && !inspect.exists && <p role="alert" className="text-[12px] text-red-300">폴더가 없습니다</p>}
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-[13px] text-zinc-300">
              이름
              <input
                aria-label="프로젝트 이름"
                value={projectName}
                maxLength={100}
                onChange={(e) => { setProjectName(e.target.value); setNameTouched(true); }}
                className="w-56 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-[13px] text-zinc-100 outline-none focus:border-zinc-500"
              />
            </label>
            {accounts.length > 1 && (
              <label className="flex items-center gap-2 text-[13px] text-zinc-300">
                계정
                <select
                  aria-label="계정"
                  value={selectedAccountId ?? ''}
                  onChange={(e) => setSelectedAccountId(e.target.value || null)}
                  className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-[13px] text-zinc-100"
                >
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isDefault ? ' (기본)' : ''}</option>)}
                </select>
              </label>
            )}
          </div>
        </section>

        {inspect?.exists && (
          <section aria-labelledby="s2" className="bg-zinc-800/60 border border-zinc-700 rounded-xl p-5 space-y-3">
            <h2 id="s2" className="text-[15px] font-semibold text-zinc-100">2. 하위 앱과 하네스</h2>
            {candidates.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px] min-w-[480px]">
                  <thead><tr className="text-zinc-500 text-left"><th className="py-1.5 px-2 font-medium">포함</th><th className="py-1.5 px-2 font-medium">이름</th><th className="py-1.5 px-2 font-medium">경로</th><th className="py-1.5 px-2 font-medium">스택</th></tr></thead>
                  <tbody>
                    {candidates.map((c) => (
                      <tr key={c.path} className="border-t border-zinc-700/60">
                        <td className="py-1.5 px-2">
                          <input
                            type="checkbox"
                            aria-label={`${c.name} 포함`}
                            checked={selected.has(c.path)}
                            onChange={() => setSelected((prev) => { const n = new Set(prev); if (n.has(c.path)) n.delete(c.path); else n.add(c.path); return n; })}
                          />
                        </td>
                        <td className="py-1.5 px-2 text-zinc-200">{c.name}</td>
                        <td className="py-1.5 px-2 font-mono text-zinc-500 text-[12px] break-all">{c.path}</td>
                        <td className="py-1.5 px-2 text-zinc-300">{c.stack ?? '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-[13px] text-zinc-500">하위 앱을 찾지 못했습니다. 폴더 전체를 하나의 프로젝트로 다룹니다.</p>
            )}
            <p className="text-[12px] text-zinc-400">
              하네스 상태: CLAUDE.md {inspect.hasClaudeMd ? '있음' : '없음'} · .claude/ {inspect.hasClaudeDir ? '있음' : '없음'}
              {!inspect.hasClaudeMd && !inspect.hasClaudeDir && ' → 등록 후 Bootstrap을 권장합니다.'}
            </p>
            <fieldset className="border border-zinc-700 rounded-lg px-4 py-3 space-y-1.5">
              <legend className="text-[12px] text-zinc-400 px-1.5">하네스 기본 쓰기 위치</legend>
              <label className="flex items-center gap-2 text-[13px] text-zinc-200">
                <input type="radio" name="mode" checked={mode === 'personal'} onChange={() => { setMode('personal'); setModeTouched(true); }} />
                개인 · 커밋 안 되는 파일 (settings.local.json, CLAUDE.local.md)
                {inspect.recommendedMode === 'personal' && <span className="text-[11px] text-emerald-300">추천</span>}
              </label>
              <label className="flex items-center gap-2 text-[13px] text-zinc-200">
                <input type="radio" name="mode" checked={mode === 'team'} onChange={() => { setMode('team'); setModeTouched(true); }} />
                팀 · CLAUDE.md, .claude/ (커밋 대상)
                {inspect.recommendedMode === 'team' && <span className="text-[11px] text-emerald-300">추천</span>}
              </label>
              <p className="text-[12px] text-zinc-500">{inspect.reason}. 나중에 하네스 개요에서 바꿀 수 있습니다.</p>
            </fieldset>
          </section>
        )}

        {inspect?.exists && (
          <section aria-labelledby="s3" className="bg-zinc-800/60 border border-zinc-700 rounded-xl p-5 space-y-2">
            <h2 id="s3" className="text-[15px] font-semibold text-zinc-100">3. 상태 보고 훅</h2>
            <label className="flex items-start gap-2.5 text-[13px] text-zinc-200 leading-relaxed">
              <input type="checkbox" className="mt-1" checked={statusHook} onChange={(e) => setStatusHook(e.target.checked)} aria-label="상태 보고 훅 설치" />
              <span>작업중 · 권한대기 · 완료 상태를 앱에 알리는 훅을 설치합니다. <code className="font-mono">.claude/settings.local.json</code>에만 쓰고 커밋되지 않습니다. 앱 밖에서 claude를 실행하면 아무 일도 하지 않습니다.</span>
            </label>
            <button onClick={() => void openPreview()} className="text-[13px] text-blue-300 hover:text-blue-200 underline underline-offset-2">설치될 내용 미리보기</button>
          </section>
        )}

        {error && <div role="alert" className="px-4 py-2.5 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{error}</div>}

        <div className="flex justify-end gap-2">
          {onCancel && <button onClick={onCancel} className="px-4 py-2.5 rounded-lg border border-zinc-700 text-[13px] text-zinc-300 hover:bg-zinc-800">취소</button>}
          <button onClick={() => void handleCreate(true)} disabled={!canSubmit} className="px-4 py-2.5 rounded-lg border border-zinc-700 text-[13px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-40">등록 후 Bootstrap</button>
          <button onClick={() => void handleCreate()} disabled={!canSubmit} className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-[13px] text-white">
            {loading ? '등록 중…' : '등록'}
          </button>
        </div>
      </div>

      {showBrowser && (
        <FolderBrowser
          initial={rootPath || undefined}
          onSelect={(p) => { setRootPath(p); setShowBrowser(false); }}
          onClose={() => setShowBrowser(false)}
        />
      )}
      {preview && (
        <DiffDialog
          title="상태 보고 훅 미리보기"
          file={preview.file}
          scope="personal"
          before={preview.before}
          after={preview.after}
          reason="등록할 때 이 내용으로 설치합니다."
          applyLabel="확인"
          onCancel={() => setPreview(null)}
          onApply={() => { setStatusHook(true); setPreview(null); }}
        />
      )}
    </div>
  );
}

function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try { return (JSON.parse(raw) as { error?: string }).error ?? raw; } catch { return raw; }
}

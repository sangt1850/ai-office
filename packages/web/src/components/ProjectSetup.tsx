import { useState, useEffect, useCallback } from 'react';
import { api } from '../api/client';
import type { Project } from '@ai-office/shared';

interface ScanCandidate {
  name: string;
  path: string;
  kind: string;
  stack: string | null;
}

const ROLE_AGENTS = [
  { id: 'planner',  icon: '📋', label: '기획',    desc: '요구사항 분석·문서 작성' },
  { id: 'tester',   icon: '🧪', label: '테스터',  desc: '테스트 작성·실행' },
  { id: 'reviewer', icon: '🔍', label: '리뷰어',  desc: '코드 리뷰·품질 점검' },
] as const;

interface Props {
  onCreated: (project: Project) => void;
}

export function ProjectSetup({ onCreated }: Props) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [projectName, setProjectName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [candidates, setCandidates] = useState<ScanCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectedRoles, setSelectedRoles] = useState<Set<string>>(new Set());
  const [showBrowser, setShowBrowser] = useState(false);

  async function handleCreate() {
    if (!projectName.trim() || !rootPath.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const proj = await api<Project>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: projectName.trim(), rootPath: rootPath.trim() }),
      });
      setProject(proj);

      // Auto scan
      const result = await api<{ candidates: ScanCandidate[] }>(
        `/api/projects/${proj.id}/scan`,
        { method: 'POST' }
      );
      setCandidates(result.candidates);
      setSelected(new Set(result.candidates.map((c) => c.path)));
      setStep(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : '오류가 발생했습니다');
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirm() {
    if (!project) return;
    setLoading(true);
    setError(null);
    try {
      const units = candidates
        .filter((c) => selected.has(c.path))
        .map((c) => ({ name: c.name, path: c.path, kind: c.kind, stack: c.stack }));

      await api(`/api/projects/${project.id}/units`, {
        method: 'PUT',
        body: JSON.stringify({ units }),
      });

      // Create selected role agents
      for (const role of selectedRoles) {
        await api(`/api/projects/${project.id}/agents`, {
          method: 'POST',
          body: JSON.stringify({ role }),
        });
      }

      onCreated(project);
    } catch (e) {
      setError(e instanceof Error ? e.message : '오류가 발생했습니다');
    } finally {
      setLoading(false);
    }
  }

  function toggleCandidate(path: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  const stackColor = (stack: string | null) => {
    if (!stack) return 'bg-zinc-700 text-zinc-400';
    const s = stack.toLowerCase();
    if (s.includes('typescript') || s.includes('ts')) return 'bg-blue-900/50 text-blue-400';
    if (s.includes('python')) return 'bg-yellow-900/50 text-yellow-400';
    if (s.includes('rust')) return 'bg-orange-900/50 text-orange-400';
    if (s.includes('go')) return 'bg-cyan-900/50 text-cyan-400';
    return 'bg-zinc-700 text-zinc-400';
  };

  return (
    <div className="flex items-center justify-center h-screen bg-zinc-900">
      <div className="w-full max-w-[520px] bg-zinc-800 rounded-xl border border-zinc-700 shadow-2xl p-8">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-9 h-9 rounded-lg bg-zinc-900 text-white flex items-center justify-center text-[13px] font-bold border border-zinc-700">
              AO
            </div>
            <span className="text-[18px] font-semibold text-zinc-100">AI Office</span>
          </div>

          {/* Step indicator */}
          <div className="flex items-center gap-2">
            {([1, 2, 3] as const).map((s, i) => (
              <div key={s} className="flex items-center gap-2">
                {i > 0 && <div className="w-8 h-px bg-zinc-600" />}
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-[14px] font-medium
                    ${step >= s ? 'bg-zinc-200 text-zinc-900' : 'bg-zinc-700 text-zinc-500'}`}
                >
                  {s}
                </div>
              </div>
            ))}
            <span className="ml-2 text-[13px] text-zinc-500">
              {step === 1 && '프로젝트 등록'}
              {step === 2 && '에이전트 선택'}
              {step === 3 && '완료'}
            </span>
          </div>
        </div>

        {error && (
          <div className="mb-4 px-3 py-2 rounded-md bg-red-900/40 border border-red-800 text-[13px] text-red-400">
            {error}
          </div>
        )}

        {/* Step 1 */}
        {step === 1 && (
          <div className="space-y-4">
            <div>
              <label className="block text-[13px] font-medium text-zinc-300 mb-1.5">
                프로젝트 이름
              </label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="내 프로젝트"
                className="w-full px-3 py-2 rounded-md border border-zinc-700 text-[14px] text-zinc-100 bg-zinc-900 outline-none focus:border-zinc-500 placeholder-zinc-600 transition-colors"
                onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-zinc-300 mb-1.5">
                루트 경로
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={rootPath}
                  onChange={(e) => setRootPath(e.target.value)}
                  placeholder="C:/workspace/my-project"
                  className="flex-1 px-3 py-2 rounded-md border border-zinc-700 text-[14px] text-zinc-100 bg-zinc-900 outline-none focus:border-zinc-500 placeholder-zinc-600 font-mono transition-colors"
                  onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
                />
                <button
                  type="button"
                  onClick={() => setShowBrowser(true)}
                  className="px-3 py-2 rounded-md border border-zinc-700 text-[14px] text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100 transition-colors shrink-0"
                  title="폴더 선택"
                >
                  📁
                </button>
              </div>
              <p className="mt-1 text-[13px] text-zinc-500">
                Git 레포 또는 여러 레포가 있는 상위 폴더를 선택하세요
              </p>
            </div>
            <button
              onClick={handleCreate}
              disabled={loading || !projectName.trim() || !rootPath.trim()}
              className="w-full py-2.5 rounded-md bg-zinc-700 text-zinc-100 text-[14px] font-medium
                hover:bg-zinc-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? '스캔 중…' : '다음'}
            </button>
          </div>
        )}

        {/* Folder browser modal */}
        {showBrowser && (
          <FolderBrowser
            initial={rootPath || undefined}
            onSelect={(p) => { setRootPath(p); setShowBrowser(false); }}
            onClose={() => setShowBrowser(false)}
          />
        )}

        {/* Step 2 */}
        {step === 2 && (
          <div>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] font-medium text-zinc-300">
                발견된 에이전트 {candidates.length}개
              </span>
              <button
                onClick={() => {
                  if (selected.size === candidates.length) {
                    setSelected(new Set());
                  } else {
                    setSelected(new Set(candidates.map((c) => c.path)));
                  }
                }}
                className="text-[13px] text-zinc-500 hover:text-zinc-200 transition-colors"
              >
                {selected.size === candidates.length ? '전체 해제' : '전체 선택'}
              </button>
            </div>

            {candidates.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-zinc-500">
                발견된 에이전트가 없습니다
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[280px] overflow-y-auto mb-4">
                {candidates.map((c) => (
                  <label
                    key={c.path}
                    className="flex items-center gap-3 px-3 py-2.5 rounded-md border border-zinc-700 hover:border-zinc-600 cursor-pointer transition-colors bg-zinc-900/50"
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(c.path)}
                      onChange={() => toggleCandidate(c.path)}
                      className="shrink-0 accent-zinc-400"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-medium text-zinc-200">{c.name}</span>
                        <span
                          className={`text-[13px] px-1.5 py-0.5 rounded font-mono ${stackColor(c.stack)}`}
                        >
                          {c.stack ?? c.kind}
                        </span>
                      </div>
                      <span className="text-[13px] text-zinc-500 font-mono truncate block">
                        {c.path}
                      </span>
                    </div>
                  </label>
                ))}
              </div>
            )}

            {/* Role agents */}
            <div className="mb-3 mt-4">
              <span className="text-[13px] font-medium text-zinc-300">
                역할 에이전트 (선택)
              </span>
              <p className="text-[12px] text-zinc-500 mt-0.5">코드 외 작업을 담당하는 에이전트를 추가합니다</p>
            </div>
            <div className="flex gap-2 mb-4">
              {ROLE_AGENTS.map((r) => {
                const isOn = selectedRoles.has(r.id);
                return (
                  <button
                    key={r.id}
                    onClick={() => setSelectedRoles((prev) => {
                      const next = new Set(prev);
                      if (next.has(r.id)) next.delete(r.id); else next.add(r.id);
                      return next;
                    })}
                    className={`flex-1 flex flex-col items-center gap-1 px-3 py-3 rounded-lg border transition-colors
                      ${isOn
                        ? 'border-blue-500/50 bg-blue-900/20 text-blue-300'
                        : 'border-zinc-700 bg-zinc-900/50 text-zinc-500 hover:border-zinc-600 hover:text-zinc-300'}`}
                  >
                    <span className="text-[18px]">{r.icon}</span>
                    <span className="text-[13px] font-medium">{r.label}</span>
                    <span className="text-[11px] opacity-70">{r.desc}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setStep(1)}
                className="flex-1 py-2.5 rounded-md border border-zinc-700 text-[14px] text-zinc-300 hover:bg-zinc-700 transition-colors"
              >
                이전
              </button>
              <button
                onClick={handleConfirm}
                disabled={loading || selected.size === 0}
                className="flex-1 py-2.5 rounded-md bg-zinc-700 text-zinc-100 text-[14px] font-medium
                  hover:bg-zinc-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {loading ? '저장 중…' : `${selected.size + selectedRoles.size}개 에이전트 확정`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Folder Browser
// ---------------------------------------------------------------------------

interface BrowseEntry {
  name: string;
  path: string;
  type: 'drive' | 'dir' | 'git';
}
interface BrowseResult {
  current: string;
  parent?: string;
  entries: BrowseEntry[];
  home: string;
}

function FolderBrowser({
  initial,
  onSelect,
  onClose,
}: {
  initial?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<BrowseResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [pathInput, setPathInput] = useState(initial ?? '');

  const browse = useCallback(async (dir?: string) => {
    setLoading(true);
    try {
      const qs = dir ? `?dir=${encodeURIComponent(dir)}` : '';
      const res = await api<BrowseResult>(`/api/fs/browse${qs}`);
      setData(res);
      setPathInput(res.current);
    } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => {
    void browse(initial || undefined);
  }, [browse, initial]);

  function handleGo() {
    if (pathInput.trim()) void browse(pathInput.trim());
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="w-full max-w-[560px] bg-zinc-800 rounded-xl border border-zinc-700 shadow-2xl flex flex-col max-h-[80vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-700">
          <span className="text-[14px] font-semibold text-zinc-100">폴더 선택</span>
          <button onClick={onClose} className="text-zinc-500 hover:text-zinc-200 text-[18px]">×</button>
        </div>

        {/* Path bar */}
        <div className="flex items-center gap-2 px-4 py-2 border-b border-zinc-700/50">
          {data?.parent && data.current !== data.parent && (
            <button
              onClick={() => void browse(data.parent)}
              className="px-2 py-1 rounded text-[13px] text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700 transition-colors shrink-0"
              title="상위 폴더"
            >
              ↑
            </button>
          )}
          {data?.home && (
            <button
              onClick={() => void browse(data.home)}
              className="px-2 py-1 rounded text-[13px] text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700 transition-colors shrink-0"
              title="홈 폴더"
            >
              🏠
            </button>
          )}
          <input
            type="text"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleGo()}
            className="flex-1 px-2 py-1 rounded bg-zinc-900 border border-zinc-700 text-[13px] text-zinc-200 font-mono outline-none focus:border-zinc-500"
          />
          <button
            onClick={handleGo}
            className="px-2 py-1 rounded text-[13px] text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700 transition-colors shrink-0"
          >
            이동
          </button>
        </div>

        {/* Entry list */}
        <div className="flex-1 overflow-y-auto px-2 py-2">
          {loading && <div className="py-4 text-center text-[13px] text-zinc-500">로딩 중…</div>}
          {!loading && data?.entries.length === 0 && (
            <div className="py-4 text-center text-[13px] text-zinc-500">하위 폴더가 없습니다</div>
          )}
          {!loading && data?.entries.map((entry) => (
            <button
              key={entry.path}
              onClick={() => void browse(entry.path)}
              onDoubleClick={() => onSelect(entry.path)}
              className="w-full text-left flex items-center gap-2 px-3 py-2 rounded-md hover:bg-zinc-700/50 transition-colors group"
            >
              <span className="text-[14px] shrink-0">
                {entry.type === 'drive' ? '💾' : entry.type === 'git' ? '📦' : '📁'}
              </span>
              <span className="text-[14px] text-zinc-200 truncate flex-1">{entry.name}</span>
              {entry.type === 'git' && (
                <span className="text-[11px] text-green-500 bg-green-900/30 px-1.5 py-0.5 rounded shrink-0">git</span>
              )}
              <span
                onClick={(e) => { e.stopPropagation(); onSelect(entry.path); }}
                className="opacity-0 group-hover:opacity-100 text-[12px] text-zinc-400 hover:text-zinc-100 px-2 py-0.5 rounded bg-zinc-700 transition-all shrink-0"
              >
                선택
              </span>
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-zinc-700">
          <span className="text-[12px] text-zinc-500 font-mono truncate max-w-[300px]">
            {data?.current ?? ''}
          </span>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-md text-[13px] text-zinc-400 hover:bg-zinc-700 transition-colors"
            >
              취소
            </button>
            <button
              onClick={() => data?.current && onSelect(data.current)}
              className="px-3 py-1.5 rounded-md bg-zinc-600 text-[13px] text-zinc-100 hover:bg-zinc-500 transition-colors"
            >
              현재 폴더 선택
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

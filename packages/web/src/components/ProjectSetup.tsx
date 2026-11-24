import { useState } from 'react';
import { api } from '../api/client';
import type { Project } from '@ai-office/shared';

interface ScanCandidate {
  name: string;
  path: string;
  kind: string;
  stack: string | null;
}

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
              {step === 2 && '저장소 선택'}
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
              <input
                type="text"
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder="C:/workspace/my-project"
                className="w-full px-3 py-2 rounded-md border border-zinc-700 text-[14px] text-zinc-100 bg-zinc-900 outline-none focus:border-zinc-500 placeholder-zinc-600 font-mono transition-colors"
                onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              />
              <p className="mt-1 text-[13px] text-zinc-500">
                Git 레포 또는 여러 레포가 있는 상위 폴더를 입력하세요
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

        {/* Step 2 */}
        {step === 2 && (
          <div>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[13px] font-medium text-zinc-300">
                발견된 저장소 {candidates.length}개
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
                발견된 저장소가 없습니다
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
                {loading ? '저장 중…' : `${selected.size}개 저장소 확정`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

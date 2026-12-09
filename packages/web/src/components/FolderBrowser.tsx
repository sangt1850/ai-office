import { useState, useEffect, useCallback } from 'react';
import { api } from '../api/client';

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

export function FolderBrowser({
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 md:p-0">
      <div className="w-full max-w-[560px] bg-zinc-800 rounded-xl border border-zinc-700 shadow-2xl flex flex-col max-h-[96dvh] md:max-h-[80vh]">
        {/* Header */}
        <div className="flex items-center justify-between pl-4 md:pl-6 pr-4 py-3 border-b border-zinc-700">
          <span className="text-[17px] font-semibold text-zinc-100">폴더 선택</span>
          <button onClick={onClose} className="btn btn-sm btn-icon text-zinc-400 hover:text-zinc-200 text-[22px]">×</button>
        </div>

        {/* Path bar */}
        <div className="flex items-center gap-2 px-4 md:px-6 py-3 border-b border-zinc-700/50">
          {data?.parent && data.current !== data.parent && (
            <button
              onClick={() => void browse(data.parent)}
              className="btn btn-icon text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700"
              title="상위 폴더"
            >
              ↑
            </button>
          )}
          {data?.home && (
            <button
              onClick={() => void browse(data.home)}
              className="btn text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700"
              title="홈 폴더"
            >
              홈
            </button>
          )}
          <input
            type="text"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleGo()}
            className="field flex-1 min-w-0 bg-zinc-900 text-zinc-200 font-mono focus:border-zinc-500"
          />
          <button
            onClick={handleGo}
            className="btn text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700"
          >
            이동
          </button>
        </div>

        {/* Entry list */}
        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {loading && <div className="py-4 text-center text-[14px] text-zinc-400">로딩 중…</div>}
          {!loading && data?.entries.length === 0 && (
            <div className="py-4 text-center text-[14px] text-zinc-400">하위 폴더가 없습니다</div>
          )}
          {!loading && data?.entries.map((entry) => (
            <button
              key={entry.path}
              onClick={() => void browse(entry.path)}
              onDoubleClick={() => onSelect(entry.path)}
              className="w-full text-left flex items-center gap-2 px-3 py-2 rounded-md hover:bg-zinc-700/50 transition-colors group"
            >
              <span className="text-[15px] shrink-0">
                {entry.type === 'drive' ? '▣' : '▸'}
              </span>
              <span className="text-[15px] text-zinc-200 truncate flex-1">{entry.name}</span>
              {entry.type === 'git' && (
                <span className="badge text-green-500 bg-green-900/30">git</span>
              )}
              <span
                onClick={(e) => { e.stopPropagation(); onSelect(entry.path); }}
                className="opacity-0 group-hover:opacity-100 text-[13px] text-zinc-400 hover:text-zinc-100 px-2 py-0.5 rounded bg-zinc-700 transition-all shrink-0"
              >
                선택
              </span>
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-x-4 gap-y-2 px-4 md:px-6 py-4 border-t border-zinc-700">
          <span className="text-[13px] text-zinc-400 font-mono truncate min-w-0 w-full md:w-auto max-w-full md:max-w-[300px]">
            {data?.current ?? ''}
          </span>
          <div className="flex gap-2 ml-auto md:ml-0">
            <button
              onClick={onClose}
              className="btn text-zinc-400 hover:bg-zinc-700"
            >
              취소
            </button>
            <button
              onClick={() => data?.current && onSelect(data.current)}
              className="btn bg-zinc-600 text-zinc-100 hover:bg-zinc-500"
            >
              현재 폴더 선택
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

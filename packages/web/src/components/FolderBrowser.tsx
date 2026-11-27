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
              홈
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
                {entry.type === 'drive' ? '▣' : '▸'}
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

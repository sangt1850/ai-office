import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { relativeTime } from '../../lib/format';
import { dirOf, formatSize, type DocFile, type DocKind } from '../../lib/docs';
import { DocViewer } from './DocViewer';

const KIND_ICON: Record<DocKind, { icon: string; label: string; cls: string }> = {
  markdown: { icon: 'MD', label: '마크다운', cls: 'text-sky-300 bg-sky-500/10 border-sky-500/30' },
  pdf: { icon: 'PDF', label: 'PDF', cls: 'text-red-300 bg-red-500/10 border-red-500/30' },
  image: { icon: 'IMG', label: '이미지', cls: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30' },
  text: { icon: 'TXT', label: '텍스트', cls: 'text-zinc-300 bg-zinc-500/10 border-zinc-500/30' },
};

const FILTERS: { id: DocKind | 'all'; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'markdown', label: '마크다운' },
  { id: 'pdf', label: 'PDF' },
  { id: 'image', label: '이미지' },
  { id: 'text', label: '텍스트' },
];

export function KindBadge({ kind }: { kind: DocKind }) {
  const k = KIND_ICON[kind];
  return <span title={k.label} className={`inline-flex items-center justify-center w-10 h-5 rounded border text-[12px] font-semibold tracking-wide shrink-0 ${k.cls}`}>{k.icon}</span>;
}

/** Project "문서" tab: documents in docs folders and root markdown; click opens the full-screen viewer. */
export function DocsPanel({ projectId }: { projectId: string }) {
  const [files, setFiles] = useState<DocFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<DocKind | 'all'>('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ files: DocFile[] }>(`/api/projects/${projectId}/docs`)
      .then((r) => { setFiles(r.files); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (files ?? []).filter((f) => (kind === 'all' || f.kind === kind) && (!q || f.path.toLowerCase().includes(q)));
  }, [files, query, kind]);

  const groups = useMemo(() => {
    const m = new Map<string, DocFile[]>();
    for (const f of visible) {
      const d = dirOf(f.path);
      const list = m.get(d) ?? [];
      list.push(f);
      m.set(d, list);
    }
    return Array.from(m.entries());
  }, [visible]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: files?.length ?? 0 };
    for (const f of files ?? []) c[f.kind] = (c[f.kind] ?? 0) + 1;
    return c;
  }, [files]);

  return (
    <div className="h-full flex flex-col bg-zinc-900">
      <div className="flex items-center gap-2 px-4 md:px-6 min-h-12 py-2 border-b border-zinc-800 shrink-0 flex-wrap">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="문서 검색 (경로·이름)"
          aria-label="문서 검색"
          className="field w-full md:w-64 bg-zinc-800 placeholder:text-zinc-500 focus:border-blue-500"
        />
        <div className="flex items-center gap-1 max-w-full overflow-x-auto no-scrollbar" role="group" aria-label="종류 필터">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setKind(f.id)}
              aria-pressed={kind === f.id}
              className={`btn btn-sm ${kind === f.id ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'}`}
            >
              {f.label}<span className="text-zinc-400">{counts[f.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="hidden md:block flex-1" />
        <button onClick={load} className="btn btn-sm text-zinc-300 border border-zinc-700 hover:bg-zinc-800">새로고침</button>
      </div>

      <div className="flex-1 overflow-auto px-4 md:px-6 py-5">
        {error && <div className="text-[14px] text-red-400">문서 목록을 읽지 못했습니다: {error}</div>}
        {!error && files === null && <div className="text-[14px] text-zinc-400">불러오는 중…</div>}
        {files && files.length === 0 && (
          <div className="mt-16 text-center text-[14px] text-zinc-400 leading-6">
            문서가 없습니다.<br />
            프로젝트 루트의 마크다운 파일과 <code className="font-mono text-zinc-400">docs/</code> 폴더(하위 폴더의 <code className="font-mono text-zinc-400">be/docs</code> 등 포함)의<br />
            마크다운·PDF·이미지·텍스트 파일을 보여줍니다.
          </div>
        )}
        {files && files.length > 0 && visible.length === 0 && <div className="text-[14px] text-zinc-400">조건에 맞는 문서가 없습니다</div>}

        {groups.map(([dir, list]) => {
          const isCollapsed = collapsed[dir] ?? false;
          return (
            <section key={dir || '/'} className="mb-5">
              <button
                onClick={() => setCollapsed((c) => ({ ...c, [dir]: !isCollapsed }))}
                className="flex items-center gap-1.5 w-full text-left py-1.5 text-[13px] font-medium text-zinc-400 hover:text-zinc-200"
                aria-expanded={!isCollapsed}
              >
                <span className="w-3 text-zinc-400">{isCollapsed ? '▸' : '▾'}</span>
                <span className="font-mono truncate min-w-0">{dir ? `${dir}/` : '프로젝트 루트'}</span>
                <span className="text-zinc-500">{list.length}</span>
              </button>
              {!isCollapsed && (
                <ul className="mt-1 rounded-lg border border-zinc-800 divide-y divide-zinc-800 overflow-hidden">
                  {list.map((f) => (
                    <li key={f.path}>
                      <button
                        onClick={() => setOpen(f.path)}
                        className="w-full flex items-center gap-3 px-3 md:px-4 py-2.5 text-left hover:bg-zinc-800/70 group"
                        data-doc-path={f.path}
                      >
                        <KindBadge kind={f.kind} />
                        <span className="flex-1 min-w-0 truncate text-[15px] text-zinc-100 group-hover:text-white">{f.name}</span>
                        <span className="hidden md:block text-[13px] text-zinc-400 tabular-nums w-20 text-right shrink-0">{formatSize(f.size)}</span>
                        <span className="text-[13px] text-zinc-400 w-auto md:w-24 text-right shrink-0" title={new Date(f.mtime).toLocaleString()}>{relativeTime(f.mtime)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      {open && (
        <DocViewer
          projectId={projectId}
          path={open}
          files={visible.length ? visible : (files ?? [])}
          onNavigate={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

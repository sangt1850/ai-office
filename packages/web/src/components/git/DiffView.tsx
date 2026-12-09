import { useEffect, useMemo, useState } from 'react';
import { collapseRows, diffLines, diffStats, sideBySide, type DiffLine, type SideItem, type SideRow } from '../../lib/diff';
import { STATUS_LABEL, type FileContents } from './types';

interface Props {
  data: FileContents | null;
  loading?: boolean;
  error?: string | null;
  /** Labels over the two columns. */
  leftLabel: string;
  rightLabel: string;
  empty?: string;
}

/** IntelliJ-style before/after view of one file. */
export function DiffView({ data, loading, error, leftLabel, rightLabel, empty = '왼쪽에서 파일을 고르면 변경 전/후를 나란히 보여줍니다' }: Props) {
  const [full, setFull] = useState(false);
  const [opened, setOpened] = useState<Set<number>>(new Set());
  useEffect(() => { setOpened(new Set()); }, [data]);

  const { rows, stats } = useMemo(() => {
    if (!data || data.binary || data.tooLarge) return { rows: [] as SideRow[], stats: { added: 0, removed: 0 } };
    const lines = diffLines(data.before ?? '', data.after ?? '');
    return { rows: sideBySide(lines), stats: diffStats(lines) };
  }, [data]);
  const items: SideItem[] = useMemo(() => (full ? rows.map((row) => ({ kind: 'row' as const, row })) : collapseRows(rows)), [rows, full]);

  if (error) return <Center tone="error">{error}</Center>;
  if (loading && !data) return <Center>불러오는 중…</Center>;
  if (!data) return <Center>{empty}</Center>;

  const st = STATUS_LABEL[data.status];
  return (
    <div className="h-full flex flex-col min-w-0" data-testid="git-diff">
      <div className="shrink-0 flex items-center gap-2 md:gap-3 px-3 h-10 border-b border-zinc-800 text-[13px]">
        <span className={`font-mono font-semibold ${st.cls}`} title={st.label}>{st.letter}</span>
        <span className="font-mono text-zinc-200 truncate min-w-0" title={data.path}>
          {data.oldPath ? <><span className="text-zinc-400">{data.oldPath} → </span>{data.path}</> : data.path}
        </span>
        {!data.binary && !data.tooLarge && (
          <span className="tabular-nums shrink-0" data-testid="git-diff-stats">
            <span className="text-emerald-300">+{stats.added}</span> <span className="text-red-300">−{stats.removed}</span>
          </span>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-zinc-400 shrink-0">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> 전체 파일 보기
        </label>
      </div>
      {data.binary ? <Center>바이너리 파일이라 내용을 비교하지 않습니다</Center>
        : data.tooLarge ? <Center>파일이 커서(1.5MB 초과) 비교를 생략했습니다</Center>
        : rows.length === 0 ? <Center>{data.before === null && data.after === '' ? '빈 새 파일입니다' : '내용 변경이 없습니다 (이름·권한만 바뀜)'}</Center>
        : (
          <div className="flex-1 overflow-auto font-mono text-[13px] leading-[18px]">
            <table className="w-full min-w-[640px] md:min-w-0 border-collapse table-fixed">
              <colgroup><col className="w-12" /><col /><col className="w-12" /><col /></colgroup>
              <thead className="sticky top-0 z-10 bg-zinc-900">
                <tr className="text-[12px] text-zinc-400 font-sans">
                  <th colSpan={2} className="text-left font-normal px-2 py-1 border-b border-r border-zinc-800">{leftLabel}{data.before === null ? ' (없음)' : ''}</th>
                  <th colSpan={2} className="text-left font-normal px-2 py-1 border-b border-zinc-800">{rightLabel}{data.after === null ? ' (삭제됨)' : ''}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => {
                  if (it.kind === 'row') return <Row key={idx} row={it.row} />;
                  if (opened.has(idx)) return it.rows.map((r, k) => <Row key={`${idx}-${k}`} row={r} />);
                  return (
                    <tr key={idx}>
                      <td colSpan={4} className="py-0.5 text-center bg-zinc-800/40 border-y border-zinc-800">
                        <button onClick={() => setOpened((s) => new Set(s).add(idx))} className="text-[12px] font-sans text-zinc-400 hover:text-zinc-100">
                          ⋯ 변경 없는 {it.rows.length}줄 펼치기
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}

function Row({ row }: { row: SideRow }) {
  return (
    <tr>
      <Cell line={row.left} side="left" changed={row.changed} />
      <Cell line={row.right} side="right" changed={row.changed} />
    </tr>
  );
}

function Cell({ line, side, changed }: { line: DiffLine | null; side: 'left' | 'right'; changed: boolean }) {
  const no = line ? (side === 'left' ? line.oldNo : line.newNo) : null;
  const bg = !line ? (changed ? 'bg-zinc-800/50' : '') : line.kind === 'del' ? 'bg-red-950/50' : line.kind === 'add' ? 'bg-emerald-950/50' : '';
  const fg = !line ? '' : line.kind === 'del' ? 'text-red-100' : line.kind === 'add' ? 'text-emerald-100' : 'text-zinc-300';
  return (
    <>
      <td className={`select-none text-right pr-2 align-top text-zinc-500 ${bg}`}>{no ?? ''}</td>
      <td className={`whitespace-pre-wrap break-all align-top pl-1 pr-2 ${bg} ${fg} ${side === 'left' ? 'border-r border-zinc-800' : ''}`}>{line?.text ?? ''}</td>
    </>
  );
}

function Center({ children, tone }: { children: React.ReactNode; tone?: 'error' }) {
  return <div className={`h-full flex items-center justify-center p-4 md:p-6 text-center text-[14px] ${tone === 'error' ? 'text-red-300' : 'text-zinc-400'}`}>{children}</div>;
}

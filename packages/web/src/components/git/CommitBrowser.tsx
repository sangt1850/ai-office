import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { DiffView } from './DiffView';
import { errText } from './common';
import { STATUS_LABEL, q, type CommitDetail, type FileContents, type LogCommit } from './types';

/** Commit list on the left; the picked commit's files and the picked file's before/after diff on the right. */
export function CommitBrowser({ repoPath, commits, empty }: { repoPath: string; commits: LogCommit[]; empty: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<FileContents | null>(null);
  const [diffErr, setDiffErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // phone only: commit list or the picked commit (md and up show both side by side)
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>('list');

  // reset only when the list really changes, not when the same list is handed in again
  const key = commits.map((c) => c.hash).join(',');
  useEffect(() => { setSelected(null); setPhonePane('list'); }, [key]);

  useEffect(() => {
    setDetail(null); setFile(null); setDiff(null);
    if (!selected) return;
    let live = true;
    api<CommitDetail>(`/api/ops/git/commit?path=${q(repoPath)}&hash=${q(selected)}`)
      .then((d) => { if (live) setDetail(d); }).catch((e) => { if (live) setErr(errText(e)); });
    return () => { live = false; };
  }, [selected, repoPath]);

  useEffect(() => {
    setDiff(null); setDiffErr(null);
    if (!selected || !file) return;
    let live = true;
    api<FileContents>(`/api/ops/git/file?path=${q(repoPath)}&commit=${q(selected)}&file=${q(file)}`)
      .then((d) => { if (live) setDiff(d); }).catch((e) => { if (live) setDiffErr(errText(e)); });
    return () => { live = false; };
  }, [selected, file, repoPath]);

  if (commits.length === 0) return <div className="px-4 md:px-6 py-5 text-[14px] text-zinc-400">{empty}</div>;
  return (
    <div className="flex flex-col md:flex-row h-full min-h-0" data-testid="commit-browser">
      <div className={`${phonePane === 'detail' ? 'hidden md:block' : 'block'} flex-1 min-h-0 md:flex-none w-full md:w-[42%] md:border-r border-zinc-800 overflow-auto`}>
        {commits.map((c) => (
          <div key={c.hash} onClick={() => { setSelected(c.hash); setPhonePane('detail'); }} data-testid="commit-row"
            className={`px-3 py-2 text-[14px] cursor-pointer ${selected === c.hash ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
            <div className="truncate text-zinc-100">{c.subject}</div>
            <div className="text-[13px] text-zinc-400">{c.short} · {c.author} · {c.date.slice(0, 10)}</div>
          </div>
        ))}
      </div>
      <div className={`${phonePane === 'detail' ? 'flex' : 'hidden md:flex'} flex-1 min-h-0 flex-col min-w-0`}>
        <div className="md:hidden flex items-center px-2 h-11 border-b border-zinc-800 shrink-0">
          <button className="btn btn-sm btn-ghost" onClick={() => setPhonePane('list')}>← 목록</button>
        </div>
        {err && <div className="px-3 py-2 text-red-300 text-[13px]">{err}</div>}
        {detail ? (
          <div className="max-h-[38%] overflow-auto border-b border-zinc-800 p-2 text-[14px] shrink-0">
            {detail.files.map((f) => {
              const st = STATUS_LABEL[f.status];
              return (
                <div key={f.path} onClick={() => setFile(f.path)} className={`flex gap-2 px-1.5 py-1 rounded cursor-pointer ${file === f.path ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
                  <span className={`w-4 font-mono ${st.cls}`}>{st.letter}</span><span className="truncate">{f.path}</span>
                </div>
              );
            })}
          </div>
        ) : <div className="p-3 text-[14px] text-zinc-400">커밋을 고르면 바뀐 파일을 보여줍니다.</div>}
        <div className="flex-1 min-h-0 overflow-hidden">
          <DiffView data={diff} error={diffErr} leftLabel="이전" rightLabel="이 커밋" empty="파일을 고르면 diff를 보여줍니다" />
        </div>
      </div>
    </div>
  );
}

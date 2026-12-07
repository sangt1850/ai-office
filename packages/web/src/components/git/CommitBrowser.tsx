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

  // reset only when the list really changes, not when the same list is handed in again
  const key = commits.map((c) => c.hash).join(',');
  useEffect(() => { setSelected(null); }, [key]);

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

  if (commits.length === 0) return <div className="p-4 text-[13px] text-zinc-500">{empty}</div>;
  return (
    <div className="flex h-full min-h-0" data-testid="commit-browser">
      <div className="w-[42%] border-r border-zinc-800 overflow-auto">
        {commits.map((c) => (
          <div key={c.hash} onClick={() => setSelected(c.hash)} data-testid="commit-row"
            className={`px-3 py-1.5 text-[13px] cursor-pointer ${selected === c.hash ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
            <div className="truncate text-zinc-100">{c.subject}</div>
            <div className="text-[12px] text-zinc-500">{c.short} · {c.author} · {c.date.slice(0, 10)}</div>
          </div>
        ))}
      </div>
      <div className="flex-1 flex flex-col min-w-0">
        {err && <div className="p-2 text-red-300 text-[12px]">{err}</div>}
        {detail ? (
          <div className="max-h-[38%] overflow-auto border-b border-zinc-800 p-2 text-[13px] shrink-0">
            {detail.files.map((f) => {
              const st = STATUS_LABEL[f.status];
              return (
                <div key={f.path} onClick={() => setFile(f.path)} className={`flex gap-2 px-1 py-0.5 cursor-pointer ${file === f.path ? 'bg-zinc-800' : 'hover:bg-zinc-900'}`}>
                  <span className={`w-4 font-mono ${st.cls}`}>{st.letter}</span><span className="truncate">{f.path}</span>
                </div>
              );
            })}
          </div>
        ) : <div className="p-3 text-[13px] text-zinc-500">커밋을 고르면 바뀐 파일을 보여줍니다.</div>}
        <div className="flex-1 min-h-0 overflow-hidden">
          <DiffView data={diff} error={diffErr} leftLabel="이전" rightLabel="이 커밋" empty="파일을 고르면 diff를 보여줍니다" />
        </div>
      </div>
    </div>
  );
}

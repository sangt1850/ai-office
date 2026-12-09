import { useEffect, useMemo, useState } from 'react';
import { harnessApi, apiError, type ChangeRecord, type FileList, type Target } from '../../lib/harness';
import { diffLines, withContext } from '../../lib/diff';
import { relativeTime, sqliteTime } from '../../lib/format';
import { DiffDialog } from '../DiffDialog';
import { Btn, SectionHeader, toScope } from './common';

const SOURCE: Record<string, string> = { manual: '수동', bootstrap: 'Bootstrap', proposal: '제안', revert: '되돌리기', move: '이동', 'hook-library': '훅 라이브러리', import: '가져오기' };

export function HistoryView({ target, files }: { target: Target; files: FileList }) {
  const [list, setList] = useState<ChangeRecord[] | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [detail, setDetail] = useState<(ChangeRecord & { before: string | null; after: string | null }) | null>(null);
  const [revert, setRevert] = useState<{ current: string; hash: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>('list');
  const [error, setError] = useState<string | null>(null);

  const load = () => harnessApi.changes(target).then((l) => { setList(l); if (sel === null && l[0]) setSel(l[0].id); }).catch((e) => setError(apiError(e).message));
  useEffect(() => { void load(); }, [files]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (sel !== null) harnessApi.change(sel).then(setDetail).catch((e) => setError(apiError(e).message)); }, [sel]);

  const lines = useMemo(() => (detail ? withContext(diffLines(detail.before ?? '', detail.after ?? ''), 3) : []), [detail]);

  async function startRevert() {
    if (!detail) return;
    setError(null);
    try {
      const f = await harnessApi.file(target, detail.key);
      setRevert({ current: f.text, hash: f.hash });
    } catch (e) { setError(apiError(e).message); }
  }

  async function doRevert() {
    if (!detail || !revert) return;
    setBusy(true);
    try {
      await harnessApi.revert(target, detail.id, revert.hash);
      setRevert(null);
      setSel(null);
      await load();
    } catch (e) {
      setError(apiError(e).message);
      setRevert(null);
    } finally { setBusy(false); }
  }

  const scope = detail ? toScope((files.project.find((f) => f.key === detail.key) ?? files.global.find((f) => f.key === detail.key))?.scope ?? (detail.key.startsWith('global:') ? 'global' : 'team')) : 'team';

  return (
    <div className="flex h-full min-h-0">
      <section aria-label="이력 목록" className={`${phonePane === 'detail' ? 'hidden md:block' : ''} w-full md:w-[300px] lg:w-[360px] shrink-0 md:border-r border-zinc-800 p-2 overflow-y-auto space-y-0.5`}>
        <h2 className="text-[17px] font-semibold text-zinc-100 px-3 pt-1 pb-2">변경 이력</h2>
        {list?.length === 0 && <p className="px-3 text-[14px] text-zinc-400">앱에서 바꾼 하네스 변경이 여기에 쌓입니다.</p>}
        {list?.map((c) => (
          <button key={c.id} data-testid="history-item" onClick={() => { setSel(c.id); setPhonePane('detail'); }} aria-pressed={c.id === sel}
            className={`w-full text-left px-3 py-2.5 rounded-md border flex flex-col gap-0.5 ${c.id === sel ? 'bg-slate-800 border-blue-500' : 'border-transparent hover:bg-zinc-900'}`}>
            <span className="flex items-center gap-2 text-[13px] text-zinc-400"><span>#{c.id} · {relativeTime(sqliteTime(c.at))}</span><span className="ml-auto">{SOURCE[c.source] ?? c.source}</span></span>
            <span className="text-[14px] text-zinc-100">{c.reason}</span>
            <span className="font-mono text-[12px] text-zinc-400 break-all">{c.key.replace(/^[a-z]+:/, '')}</span>
          </button>
        ))}
      </section>
      <div className={`${phonePane === 'list' ? 'hidden md:block' : ''} flex-1 min-w-0 overflow-y-auto px-4 md:px-6 py-5 space-y-4`}>
        <button onClick={() => setPhonePane('list')} className="btn btn-sm btn-ghost md:hidden">← 목록</button>
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>}
        {detail && (
          <>
            <SectionHeader title={detail.reason} sub={`#${detail.id} · ${sqliteTime(detail.at)} · ${SOURCE[detail.source] ?? detail.source}`}>
              <Btn onClick={() => void startRevert()}>이 변경 되돌리기</Btn>
            </SectionHeader>
            <div className="text-[14px] text-zinc-400 font-mono break-all">{detail.abs}</div>
            <pre className="m-0 py-2 font-mono text-[13px] leading-[1.7] bg-sunken border border-zinc-800 rounded-lg overflow-x-auto" data-testid="history-diff">
              {lines.map((l, i) => l.kind === 'gap'
                ? <div key={i} className="px-3 text-zinc-500">⋯ {l.count}줄 같음</div>
                : <div key={i} className={`px-3 whitespace-pre ${l.kind === 'add' ? 'bg-emerald-950 text-emerald-300' : l.kind === 'del' ? 'bg-red-950/70 text-red-300' : 'text-zinc-400'}`}>{l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}</div>)}
              {detail.before === null && <div className="px-3 text-zinc-400">(새로 만든 파일)</div>}
              {detail.after === null && <div className="px-3 text-zinc-400">(삭제한 파일)</div>}
            </pre>
            <p className="text-[13px] text-zinc-400">되돌리기도 새 변경으로 기록되고, 변경 확인을 거칩니다. 이력은 로컬 DB에만 있고 하네스 동작과는 무관합니다.</p>
          </>
        )}
      </div>
      {revert && detail && (
        <DiffDialog
          title={`#${detail.id} 되돌리기`}
          file={detail.abs}
          scope={scope}
          before={revert.current}
          after={detail.before ?? ''}
          reason={`#${detail.id} "${detail.reason}" 이전 상태로`}
          applyLabel="되돌리기"
          busy={busy}
          onCancel={() => setRevert(null)}
          onApply={() => void doRevert()}
        />
      )}
    </div>
  );
}

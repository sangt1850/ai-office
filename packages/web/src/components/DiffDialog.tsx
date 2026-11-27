import { useEffect, useMemo } from 'react';
import { diffLines, diffStats, withContext } from '../lib/diff';

export type Scope = 'personal' | 'team' | 'global';

export interface DiffFile {
  file: string;
  scope: Scope;
  before: string;
  after: string;
}

interface Props {
  title: string;
  /** Single file (legacy props) or several files */
  file?: string;
  scope?: Scope;
  before?: string;
  after?: string;
  files?: DiffFile[];
  reason?: string;
  /** Number of open terminals that will keep the old harness until restarted */
  runningTerminals?: number;
  /** Override the "적용" line */
  applyNote?: string;
  applyLabel?: string;
  busy?: boolean;
  error?: string | null;
  onCancel(): void;
  onApply(): void;
}

const SCOPE_LABEL: Record<Scope, string> = { personal: '개인 · 커밋 안 됨', team: '팀 · 커밋 대상', global: '전역 · 모든 프로젝트' };
const SCOPE_CLASS: Record<Scope, string> = {
  personal: 'bg-violet-950 text-violet-200',
  team: 'bg-blue-950 text-blue-200',
  global: 'bg-teal-950 text-teal-200',
};

export function ScopeBadge({ scope }: { scope: Scope }) {
  return <span className={`text-[11px] px-1.5 py-0.5 rounded ${SCOPE_CLASS[scope]}`}>{SCOPE_LABEL[scope]}</span>;
}

/** The only way the UI writes harness files: show the diff, then apply. */
export function DiffDialog(props: Props) {
  const files: DiffFile[] = props.files ?? [{ file: props.file ?? '', scope: props.scope ?? 'personal', before: props.before ?? '', after: props.after ?? '' }];
  const hasTeam = files.some((f) => f.scope === 'team');
  const noChange = files.every((f) => f.before === f.after);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !props.busy) props.onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4" onClick={() => !props.busy && props.onCancel()}>
      <div role="dialog" aria-modal="true" aria-labelledby="diff-title" className="w-full max-w-[860px] max-h-[90vh] flex flex-col bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 pt-5 pb-3 border-b border-zinc-800">
          <h2 id="diff-title" className="text-[17px] font-semibold text-zinc-100">{props.title}</h2>
          <p className="text-[13px] text-zinc-400 mt-1">적용하면 아래 내용대로 파일에 씁니다. 이전 내용은 백업되고 변경 이력에 남습니다.</p>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {files.map((f) => <FileDiff key={f.file} f={f} />)}
          <dl className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
            {props.reason && (<><dt className="text-zinc-500">이유</dt><dd className="text-zinc-200">{props.reason}</dd></>)}
            <dt className="text-zinc-500">적용</dt>
            <dd className="text-zinc-200" data-testid="apply-note">
              {props.applyNote ?? (
                <>
                  새로 여는 터미널부터 적용됩니다.
                  {props.runningTerminals ? ` 실행 중인 터미널 ${props.runningTerminals}개는 다시 열어야 반영됩니다.` : ''}
                </>
              )}
            </dd>
          </dl>
          {hasTeam && (
            <div role="note" className="px-3 py-2 rounded-lg bg-amber-950/50 border border-amber-800 text-[13px] text-amber-100">
              커밋 대상 파일입니다. 적용하면 git 변경으로 잡히고 팀원에게도 영향을 줄 수 있습니다.
            </div>
          )}
          {props.error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{props.error}</div>}
        </div>
        <div className="flex justify-end gap-2 px-6 py-3 border-t border-zinc-800">
          <button onClick={props.onCancel} disabled={props.busy} className="px-4 py-2 rounded-lg border border-zinc-700 text-[13px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">취소</button>
          <button onClick={props.onApply} disabled={props.busy || noChange} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-[13px] text-white">
            {props.busy ? '적용 중…' : noChange ? '변경 없음' : (props.applyLabel ?? '적용')}
          </button>
        </div>
      </div>
    </div>
  );
}

function FileDiff({ f }: { f: DiffFile }) {
  const lines = useMemo(() => diffLines(f.before, f.after), [f.before, f.after]);
  const view = useMemo(() => withContext(lines, 3), [lines]);
  const stats = diffStats(lines);
  return (
    <div className="border border-zinc-800 rounded-lg overflow-hidden" data-testid="diff-file">
      <div className="flex items-center gap-2 px-3 py-2 bg-zinc-950/60 border-b border-zinc-800 flex-wrap">
        <span className="font-mono text-[12px] text-zinc-200 break-all">{f.file}</span>
        <ScopeBadge scope={f.scope} />
        {f.before === '' && f.after !== '' && <span className="text-[11px] text-emerald-300">새 파일</span>}
        {f.after === '' && f.before !== '' && <span className="text-[11px] text-red-300">삭제</span>}
        <span className="ml-auto text-[12px]"><span className="text-emerald-400">+{stats.added}</span> <span className="text-red-400">−{stats.removed}</span></span>
      </div>
      <pre className="m-0 py-2 font-mono text-[12px] leading-[1.7] bg-[#0c0c0e] overflow-x-auto max-h-[360px]">
        {view.map((l, idx) => l.kind === 'gap'
          ? <div key={idx} className="px-3 text-zinc-600">⋯ {l.count}줄 같음</div>
          : (
            <div key={idx} className={`px-3 whitespace-pre ${l.kind === 'add' ? 'bg-emerald-950 text-emerald-300' : l.kind === 'del' ? 'bg-red-950/70 text-red-300' : 'text-zinc-500'}`}>
              {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}
            </div>
          ))}
        {view.length === 0 && <div className="px-3 text-zinc-600">(빈 파일)</div>}
      </pre>
    </div>
  );
}

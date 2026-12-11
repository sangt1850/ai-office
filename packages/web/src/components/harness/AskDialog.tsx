import { useState } from 'react';
import { harnessApi, apiError } from '../../lib/harness';
import { useAppStore } from '../../stores/app';
import { Btn } from './common';

export interface AskRequest {
  projectId: string;
  title: string;
  /** prefilled request text; the user can edit it */
  request: string;
  /** harness file keys the request is about */
  keys?: string[];
  proposalId?: number | null;
}

/**
 * "터미널에서 Claude에게 맡기기": the main way to change a harness. Opens a new Claude Code terminal
 * with the request; Claude edits the files and the user approves in the terminal as usual.
 */
export function AskDialog({ ask, onClose }: { ask: AskRequest; onClose: () => void }) {
  const [text, setText] = useState(ask.request);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const openTerminal = useAppStore((s) => s.openTerminal);

  async function run(open: boolean) {
    setBusy(true);
    setError(null);
    try {
      const r = await harnessApi.ask({ projectId: ask.projectId, request: text, keys: ask.keys ?? [], proposalId: ask.proposalId ?? null, open });
      if (open && r.terminal) { onClose(); openTerminal(ask.projectId, r.terminal.ptyId); return; }
      await navigator.clipboard.writeText(r.file ? r.prompt : r.full);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) { setError(apiError(e).message); } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="ask-title" className="w-full max-w-[680px] max-h-[92dvh] flex flex-col bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="shrink-0 px-4 md:px-6 py-4 border-b border-zinc-800 space-y-1">
          <h2 id="ask-title" className="text-[17px] font-semibold text-zinc-100 [overflow-wrap:anywhere]">{ask.title}</h2>
          <p className="text-[14px] text-zinc-400">새 터미널에서 Claude Code가 이 요청을 받아 하네스 파일을 고칩니다. 바꿀 내용은 터미널에서 확인하고 승인하세요. 앱은 파일을 직접 쓰지 않고, 바뀐 결과를 지도와 변경 이력에서 보여 줍니다.</p>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-6 py-4 space-y-3">
          <label className="block space-y-1">
            <span className="text-[13px] text-zinc-400">요청</span>
            <textarea aria-label="요청" data-testid="ask-text" value={text} onChange={(e) => setText(e.target.value)} rows={7}
              className="field w-full font-sans text-[14px] leading-6 resize-y" />
          </label>
          {(ask.keys?.length ?? 0) > 0 && (
            <div className="text-[13px] text-zinc-400">관련 파일: {ask.keys!.map((k) => <code key={k} className="font-mono mr-2">{k.replace(/^[a-z]+:/, '')}</code>)}</div>
          )}
          {ask.proposalId ? <p className="text-[13px] text-zinc-400">제안의 근거(실행기록 발췌)를 함께 보냅니다.</p> : null}
          {error && <p role="alert" className="text-[14px] text-red-300">{error}</p>}
        </div>
        <div className="shrink-0 px-4 md:px-6 py-3 border-t border-zinc-800 flex items-center justify-end gap-2 flex-wrap">
          <Btn onClick={onClose} disabled={busy}>취소</Btn>
          <Btn onClick={() => void run(false)} disabled={busy || !text.trim()} testId="ask-copy">{copied ? '복사했습니다' : '요청 복사'}</Btn>
          <Btn kind="primary" onClick={() => void run(true)} disabled={busy || !text.trim()} testId="ask-open">{busy ? '여는 중…' : '터미널에서 시작'}</Btn>
        </div>
      </div>
    </div>
  );
}

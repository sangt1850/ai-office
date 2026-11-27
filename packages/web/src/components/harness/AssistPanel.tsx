import { useEffect, useRef, useState } from 'react';
import { harnessApi, apiError, type AssistMessage, type Target } from '../../lib/harness';

interface Props {
  target: Target;
  threadKey: string;
  fileKey: string;
  draft: string;
  /** Extra context for Claude (e.g. the proposal's evidence) */
  context?: string;
  placeholder?: string;
  onDraft(draft: string, version: number): void;
  onClose?(): void;
}

const dirsKey = (t: Target) => `aioffice.assist.readDirs.${t.projectId ?? t.accountId ?? 'global'}`;
function loadDirs(t: Target): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(dirsKey(t)) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}
function saveDirs(t: Target, dirs: string[]): void {
  try { localStorage.setItem(dirsKey(t), JSON.stringify(dirs)); } catch { /* storage unavailable */ }
}

/** Chat with Claude about a draft. Claude only returns drafts; nothing is written here. */
export function AssistPanel({ target, threadKey, fileKey, draft, context, placeholder, onDraft, onClose }: Props) {
  const [messages, setMessages] = useState<AssistMessage[]>([]);
  const [text, setText] = useState('');
  const [model, setModel] = useState<'haiku' | 'sonnet'>('haiku');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readDirs, setReadDirs] = useState<string[]>(() => loadDirs(target));
  const [dirInput, setDirInput] = useState('');
  const list = useRef<HTMLDivElement>(null);

  function addDir() {
    const d = dirInput.trim().replace(/^"(.*)"$/, '$1');
    if (!d) return;
    const next = readDirs.includes(d) ? readDirs : [...readDirs, d];
    setReadDirs(next); saveDirs(target, next); setDirInput('');
  }
  function removeDir(d: string) {
    const next = readDirs.filter((x) => x !== d);
    setReadDirs(next); saveDirs(target, next);
  }

  useEffect(() => {
    harnessApi.assistMessages(threadKey).then(setMessages).catch(() => setMessages([]));
  }, [threadKey]);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages, busy]);

  async function send() {
    const msg = text.trim();
    if (!msg || busy) return;
    setBusy(true);
    setError(null);
    setMessages((m) => [...m, { id: -Date.now(), role: 'user', text: msg, draft: null, draftVersion: null, at: new Date().toISOString() }]);
    setText('');
    try {
      const r = await harnessApi.assist(target, { threadKey, key: fileKey, draft, message: msg, model, context, readDirs: readDirs.length ? readDirs : undefined });
      setMessages(r.messages);
      if (r.draft !== null && r.draftVersion !== null) onDraft(r.draft, r.draftVersion);
    } catch (e) {
      setError(apiError(e).message);
      setText(msg);
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    await harnessApi.assistClear(threadKey).catch(() => {});
    setMessages([]);
  }

  return (
    <aside aria-label="Claude에게 수정 요청" className="flex flex-col min-h-0 h-full bg-[#141416] border-l border-zinc-800" data-testid="assist-panel">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-zinc-800">
        <span className="font-semibold text-[14px] text-zinc-100 flex-1">Claude에게 수정 요청</span>
        <select aria-label="모델" value={model} onChange={(e) => setModel(e.target.value as 'haiku' | 'sonnet')} className="bg-zinc-950 border border-zinc-700 rounded-md px-1.5 py-1 text-[12px] text-zinc-300">
          <option value="haiku">haiku</option>
          <option value="sonnet">sonnet</option>
        </select>
        {messages.length > 0 && <button onClick={() => void clear()} className="text-[12px] text-zinc-400 hover:text-zinc-100">대화 지우기</button>}
        {onClose && <button aria-label="대화 패널 닫기" onClick={onClose} className="text-zinc-400 hover:text-zinc-100">×</button>}
      </div>
      <div className="px-4 py-2.5 border-b border-zinc-800 space-y-1.5" data-testid="assist-read-dirs">
        <div className="text-[12px] text-zinc-400">읽을 폴더 <span className="text-zinc-600">· 선택. 넣으면 Claude가 그 안의 파일을 읽기만 합니다</span></div>
        {readDirs.map((d) => (
          <div key={d} className="flex items-center gap-1.5 text-[12px]">
            <span className="flex-1 min-w-0 truncate font-mono text-zinc-300" title={d}>{d}</span>
            <button aria-label={`${d} 읽기 허용 해제`} onClick={() => removeDir(d)} className="text-zinc-500 hover:text-zinc-100">×</button>
          </div>
        ))}
        <div className="flex gap-1.5">
          <input aria-label="읽을 폴더 경로" value={dirInput} onChange={(e) => setDirInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDir(); } }}
            placeholder="예: C:\bizbee\crm" className="flex-1 min-w-0 bg-zinc-950 border border-zinc-700 rounded-md px-2 py-1 font-mono text-[12px] text-zinc-100 outline-none focus:border-zinc-500" />
          <button onClick={addDir} disabled={!dirInput.trim()} className="px-2 py-1 rounded-md border border-zinc-700 text-[12px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-40">추가</button>
        </div>
      </div>
      <div ref={list} className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-[13px] leading-relaxed">
        {messages.length === 0 && !busy && (
          <p className="text-zinc-500">어떻게 고칠지 말해주세요. 예: "6번째 줄 경고 고쳐줘", "이 규칙은 web에만 해당돼"</p>
        )}
        {messages.map((m) => (
          <div key={m.id} data-testid={`assist-${m.role}`} className={m.role === 'user'
            ? 'ml-auto max-w-[85%] bg-blue-900 text-blue-50 rounded-2xl rounded-br-sm px-3 py-2 whitespace-pre-wrap'
            : 'max-w-[92%] bg-zinc-800 text-zinc-100 rounded-2xl rounded-bl-sm px-3 py-2 whitespace-pre-wrap'}>
            {m.text}
            {m.draftVersion !== null && <div className="mt-1 text-[11px] text-emerald-300">초안 v{m.draftVersion} 반영됨</div>}
          </div>
        ))}
        {busy && <div className="max-w-[92%] bg-zinc-800 text-zinc-400 rounded-2xl px-3 py-2">{readDirs.length ? '파일을 읽고 초안 고치는 중… (길면 몇 분 걸립니다)' : '초안 고치는 중…'}</div>}
        {error && <div role="alert" className="text-red-300">{error}</div>}
      </div>
      <div className="p-3 border-t border-zinc-800 space-y-2">
        <textarea
          aria-label="요청 입력"
          rows={3}
          value={text}
          placeholder={placeholder ?? '어떻게 고칠지 말해주세요'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
          className="w-full resize-none bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-[13px] text-zinc-100 outline-none focus:border-zinc-500"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] text-zinc-500">Claude는 초안만 고칩니다. 저장은 변경 확인 후.</span>
          <button onClick={() => void send()} disabled={busy || !text.trim()} className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-[13px] text-white">보내기</button>
        </div>
      </div>
    </aside>
  );
}

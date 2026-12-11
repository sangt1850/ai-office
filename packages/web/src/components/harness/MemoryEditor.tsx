import { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../stores/app';
import { harnessApi, apiError, type FileList, type FileView, type Issue, type Target, SCOPE_LABEL } from '../../lib/harness';
import { ScopeBadge } from '../DiffDialog';
import { CodeArea, IssueList, MarkdownPreview, useApply, toScope, Btn } from './common';
import { AskDialog, type AskRequest } from './AskDialog';
import { AssistPanel } from './AssistPanel';

interface Props {
  target: Target;
  layer: 'project' | 'global';
  files: FileList;
  reload(): void;
}

export function headings(text: string): Array<{ line: number; level: number; title: string }> {
  const out: Array<{ line: number; level: number; title: string }> = [];
  let fence = false;
  text.split(/\r?\n/).forEach((ln, i) => {
    if (/^\s*```/.test(ln)) fence = !fence;
    const m = !fence && /^(#{1,6})\s+(.*)$/.exec(ln);
    if (m) out.push({ line: i + 1, level: m[1]!.length, title: m[2]!.trim() });
  });
  return out;
}

/** Insert "- rule" at the end of the section that starts at `headingLine` (or the end of the file). */
export function insertRule(text: string, headingLine: number | null, rule: string): string {
  const r = rule.trim();
  if (!r) return text;
  const lines = text.split('\n');
  const trailingNl = text.endsWith('\n');
  if (trailingNl) lines.pop();
  const item = /^[-*]\s/.test(r) ? r : `- ${r}`;
  if (headingLine === null) {
    return [...lines, item].join('\n') + '\n';
  }
  const level = (/^(#+)/.exec(lines[headingLine - 1] ?? '')?.[1] ?? '#').length;
  let end = lines.length;
  for (let i = headingLine; i < lines.length; i++) {
    const m = /^(#+)\s/.exec(lines[i]!);
    if (m && m[1]!.length <= level) { end = i; break; }
  }
  // place after the last non-empty line of the section
  let insertAt = end;
  while (insertAt > headingLine && !lines[insertAt - 1]!.trim()) insertAt--;
  lines.splice(insertAt, 0, item);
  return lines.join('\n') + '\n';
}

export function MemoryEditor({ target, layer, files, reload }: Props) {
  const focus = useAppStore((s) => s.harnessFocus);
  const candidates = (layer === 'project' ? files.project : files.global).filter((f) => f.kind === 'memory');
  const defaultKey = (focus && candidates.some((c) => c.key === focus) ? focus : null)
    ?? candidates.find((c) => c.exists)?.key ?? candidates[0]?.key ?? '';
  const [key, setKey] = useState(defaultKey);
  const [file, setFile] = useState<FileView | null>(null);
  const [draft, setDraft] = useState('');
  const [issues, setIssues] = useState<Issue[]>([]);
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const [section, setSection] = useState<string>('');
  const [rule, setRule] = useState('');
  const [assistOpen, setAssistOpen] = useState(false);
  const [ask, setAsk] = useState<AskRequest | null>(null);
  const [aiMarked, setAiMarked] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { open, dialog } = useApply(target, files.runningTerminals);

  useEffect(() => { if (focus && candidates.some((c) => c.key === focus)) setKey(focus); }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = () => {
    if (!key) return;
    // A late response (e.g. StrictMode's second load) must not wipe what the user typed meanwhile
    const started = draft;
    harnessApi.file(target, key).then((f) => { setFile(f); setDraft((cur) => (cur === started ? f.text : cur)); setIssues(f.issues); setError(null); setAiMarked(null); })
      .catch((e) => setError(apiError(e).message));
  };
  useEffect(load, [key, target.projectId, target.accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  // validate the draft as it changes
  useEffect(() => {
    if (!file) return;
    const t = setTimeout(() => {
      harnessApi.validate(target, key, draft).then((r) => setIssues(r.issues)).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [draft, file, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const hs = useMemo(() => headings(draft), [draft]);
  const dirty = !!file && draft !== file.text;

  function save() {
    if (!file) return;
    open({
      title: `${file.key.replace(/^[a-z]+:/, '')} 저장`,
      reason: aiMarked ? `Claude 초안 v${aiMarked} 반영` : '편집기에서 수정',
      files: [{ key: file.key, file: file.abs, scope: toScope(file.scope), before: file.text, after: draft, text: draft, expectedHash: file.hash }],
      onDone: () => { load(); reload(); },
    });
  }

  const threadKey = `edit:${target.projectId ?? target.accountId ?? 'global'}:${key}`;

  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0">
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto px-4 md:px-6 py-5 space-y-4">
        <div className="flex items-center gap-2 flex-wrap">
          <div role="tablist" aria-label="메모리 파일" className="flex gap-1 max-w-full overflow-x-auto no-scrollbar">
            {candidates.map((c) => (
              <button key={c.key} role="tab" aria-selected={c.key === key} onClick={() => setKey(c.key)}
                className={`shrink-0 whitespace-nowrap inline-flex items-center h-9 md:h-8 px-3 rounded-md font-mono text-[14px] ${c.key === key ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-900'}`}>
                {c.rel}{!c.exists && <span className="ml-1 text-[12px] text-zinc-400">(없음)</span>}
                {c.issues.length > 0 && <span className="ml-1 text-[12px] text-amber-300">⚠{c.issues.length}</span>}
              </button>
            ))}
          </div>
          {file && <ScopeBadge scope={toScope(file.scope)} />}
          {file && <span className="text-[13px] text-zinc-400">{file.exists ? `${draft.split('\n').length - (draft.endsWith('\n') ? 1 : 0)}줄` : '새 파일'} · {SCOPE_LABEL[file.scope]}</span>}
          <div className="ml-auto flex items-center gap-2 flex-wrap">
            <div role="tablist" className="segmented">
              <button role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>편집</button>
              <button role="tab" aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>미리보기</button>
            </div>
            {!assistOpen && <Btn onClick={() => setAssistOpen(true)}>Claude에게 수정 요청</Btn>}
            {target.projectId && file && <Btn onClick={() => setAsk({ projectId: target.projectId!, title: `${file.key.replace(/^[a-z]+:/, '')} 터미널에서 고치기`, request: '', keys: [file.key] })} testId="editor-ask">터미널에서 맡기기</Btn>}
            <Btn kind="ghost" disabled={!dirty} onClick={() => { if (file) { setDraft(file.text); setAiMarked(null); } }}>되돌리기</Btn>
            <Btn kind="primary" disabled={!dirty} onClick={save}>변경 확인</Btn>
          </div>
        </div>

        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>}
        {aiMarked && <div className="text-[13px] text-emerald-300">Claude 초안 v{aiMarked}이 편집기에 반영됐습니다. 확인 후 저장하세요.</div>}

        <div className="card flex gap-2 flex-wrap items-center px-4 py-3">
          <span className="text-[14px] text-zinc-300">규칙 한 줄 추가</span>
          <select aria-label="섹션" value={section} onChange={(e) => setSection(e.target.value)} className="field max-w-full">
            <option value="">파일 끝</option>
            {hs.map((h) => <option key={h.line} value={String(h.line)}>{'#'.repeat(h.level)} {h.title}</option>)}
          </select>
          <input aria-label="규칙 내용" value={rule} onChange={(e) => setRule(e.target.value)} placeholder="예: 날짜는 LocalDate만 사용한다"
            onKeyDown={(e) => { if (e.key === 'Enter') { setDraft((d) => insertRule(d, section ? Number(section) : null, rule)); setRule(''); } }}
            className="field flex-1 min-w-[200px] focus:border-zinc-500" />
          <Btn disabled={!rule.trim()} onClick={() => { setDraft((d) => insertRule(d, section ? Number(section) : null, rule)); setRule(''); }}>추가</Btn>
        </div>

        <div className="flex gap-4">
          {hs.length > 0 && (
            <nav aria-label="문서 개요" className="w-[180px] shrink-0 space-y-0.5 text-[14px] hidden lg:block">
              <div className="text-[13px] text-zinc-400 px-2 pb-1">문서 개요</div>
              {hs.map((h) => {
                const warn = issues.some((i) => i.line && i.line > h.line && (hs.find((x) => x.line > h.line)?.line ?? Infinity) > i.line);
                return (
                  <div key={h.line} className="px-2 py-0.5 text-zinc-300 truncate" style={{ paddingLeft: `${(h.level - 1) * 10 + 8}px` }}>
                    {h.title}{warn && <span className="ml-1 text-amber-300">⚠</span>}
                  </div>
                );
              })}
            </nav>
          )}
          <div className="flex-1 min-w-0 space-y-3">
            {tab === 'edit'
              ? <CodeArea label="메모리 파일 내용" testId="memory-editor" value={draft} onChange={(v) => { setDraft(v); }} issues={issues} minRows={22} />
              : <div className="border border-zinc-800 rounded-lg p-4 bg-zinc-950/40 min-h-[300px]"><MarkdownPreview text={draft} /></div>}
            <IssueList issues={issues} />
          </div>
        </div>
      </div>
      {assistOpen && file && (
        <div className="fixed inset-0 z-40 md:static md:z-auto h-dvh md:h-[55%] lg:h-auto w-full lg:w-[360px] shrink-0 min-h-0">
          <AssistPanel
            target={target}
            threadKey={threadKey}
            fileKey={key}
            draft={draft}
            onDraft={(d, v) => { setDraft(d); setAiMarked(v); }}
            onClose={() => setAssistOpen(false)}
          />
        </div>
      )}
      {dialog}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

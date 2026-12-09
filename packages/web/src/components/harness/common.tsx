import { useRef, useState, useCallback, type ReactNode } from 'react';
import { DiffDialog, type DiffFile, type Scope } from '../DiffDialog';
import { harnessApi, apiError, type Issue, type Target, type HarnessScope, type ChangeRecord } from '../../lib/harness';

/** Plain-text editor with a line-number gutter and issue markers. */
export function CodeArea({ value, onChange, issues = [], label, minRows = 18, readOnly = false, testId }: {
  value: string;
  onChange?: (v: string) => void;
  issues?: Issue[];
  label: string;
  minRows?: number;
  readOnly?: boolean;
  testId?: string;
}) {
  const gutter = useRef<HTMLDivElement>(null);
  const lines = Math.max(value.split('\n').length, minRows);
  const issueLines = new Map<number, Issue>();
  for (const i of issues) if (i.line && !issueLines.has(i.line)) issueLines.set(i.line, i);
  return (
    <div className="flex border border-zinc-800 rounded-lg overflow-hidden bg-sunken font-mono text-[14px] leading-[1.75]">
      <div ref={gutter} aria-hidden="true" className="select-none overflow-hidden text-right py-3 bg-zinc-950/70 border-r border-zinc-800" style={{ maxHeight: `${minRows * 1.75 + 1.5}rem` }}>
        {Array.from({ length: lines }, (_, i) => {
          const iss = issueLines.get(i + 1);
          return (
            <div key={i} className={`px-2.5 ${iss ? (iss.level === 'error' ? 'bg-red-950 text-red-300' : 'bg-amber-950 text-amber-200') : 'text-zinc-500'}`} title={iss?.message}>
              {i + 1}
            </div>
          );
        })}
      </div>
      <textarea
        aria-label={label}
        data-testid={testId}
        value={value}
        readOnly={readOnly}
        spellCheck={false}
        onChange={(e) => onChange?.(e.target.value)}
        onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
        rows={minRows}
        className="flex-1 min-w-0 resize-y bg-transparent text-zinc-200 px-3 py-3 outline-none whitespace-pre overflow-auto"
        style={{ minHeight: `${minRows * 1.75 + 1.5}rem` }}
      />
    </div>
  );
}

export function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="space-y-1" data-testid="issues">
      {issues.map((i, idx) => (
        <li key={idx} className={`px-3 py-1.5 rounded-md text-[14px] ${i.level === 'error' ? 'bg-red-950/70 text-red-200 border border-red-900' : 'bg-amber-950/50 text-amber-100 border border-amber-900/60'}`}>
          {i.line ? `${i.line}번째 줄 · ` : ''}{i.message}
        </li>
      ))}
    </ul>
  );
}

/** Tiny markdown renderer for previews (headings, lists, code, paragraphs). */
export function MarkdownPreview({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const lines = text.split(/\r?\n/);
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const ln = lines[i]!;
    if (/^```/.test(ln)) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i]!)) { buf.push(lines[i]!); i++; }
      i++;
      out.push(<pre key={key++} className="bg-zinc-950 border border-zinc-800 rounded-md p-3 font-mono text-[13px] overflow-x-auto">{buf.join('\n')}</pre>);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(ln);
    if (h) {
      const size = ['text-[22px]', 'text-[17px]', 'text-[15px]', 'text-[15px]', 'text-[15px]', 'text-[15px]'][h[1]!.length - 1];
      out.push(<div key={key++} className={`${size} font-semibold text-zinc-100 mt-4 mb-1`}>{inline(h[2]!)}</div>);
      i++;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(ln)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]!)) { items.push(lines[i]!.replace(/^\s*([-*]|\d+\.)\s+/, '')); i++; }
      out.push(<ul key={key++} className="list-disc pl-4 md:pl-6 space-y-0.5">{items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>);
      continue;
    }
    if (!ln.trim()) { i++; continue; }
    out.push(<p key={key++} className="my-1.5">{inline(ln)}</p>);
    i++;
  }
  return <div className="text-[15px] text-zinc-300 leading-relaxed" data-testid="md-preview">{out}</div>;
}

function inline(s: string): ReactNode[] {
  const parts = s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((p, i) => {
    if (p.startsWith('`') && p.endsWith('`') && p.length > 1) return <code key={i} className="font-mono text-[13px] bg-zinc-800 rounded px-1">{p.slice(1, -1)}</code>;
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={i} className="text-zinc-100">{p.slice(2, -2)}</strong>;
    return <span key={i}>{p}</span>;
  });
}

/** Settings and skills are watched live by Claude Code; CLAUDE.md is read at session start. */
export function applyNoteFor(keys: string[], running: number): string {
  const memory = keys.some((k) => /CLAUDE(\.local)?\.md$/.test(k));
  if (memory) return `CLAUDE.md는 새로 여는 터미널부터 적용됩니다.${running ? ` 실행 중인 터미널 ${running}개는 다시 열어야 반영됩니다.` : ''}`;
  return '설정·스킬은 실행 중인 세션에도 바로 반영됩니다(Claude Code가 파일 변경을 감지).';
}

export function toScope(s: HarnessScope): Scope {
  return s === 'global' ? 'global' : s === 'team' ? 'team' : 'personal';
}

export interface PendingWrite {
  title: string;
  reason: string;
  files: Array<DiffFile & { key: string; text: string | null; expectedHash: string }>;
  applyLabel?: string;
  /** Replaces the default "when does this take effect" line (skill/settings are live, CLAUDE.md is not) */
  applyNote?: string;
  source?: string;
  onDone?: (changes: ChangeRecord[]) => void;
}

/** Shared "변경 확인 → 적용" flow with conflict handling. */
export type Writer = (key: string, text: string | null, expectedHash: string, reason: string, source: string) => Promise<ChangeRecord>;

/** `writer` replaces the harness write (e.g. the skill store). Keep it stable (module-level). */
export function useApply(target: Target, runningTerminals: number, writer?: Writer) {
  const [pending, setPending] = useState<PendingWrite | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback((p: PendingWrite) => { setError(null); setPending(p); }, []);

  const apply = useCallback(async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      const changes: ChangeRecord[] = [];
      for (const f of pending.files) {
        const source = pending.source ?? 'manual';
        changes.push(await (writer ? writer(f.key, f.text, f.expectedHash, pending.reason, source) : harnessApi.write(target, f.key, f.text, f.expectedHash, pending.reason, source)));
      }
      const done = pending.onDone;
      setPending(null);
      done?.(changes);
    } catch (e) {
      const { message, data } = apiError(e);
      setError(data['currentHash'] ? `${message} 닫고 다시 열면 최신 내용을 불러옵니다.` : message);
    } finally {
      setBusy(false);
    }
  }, [pending, target, writer]);

  const dialog = pending ? (
    <DiffDialog
      title={pending.title}
      files={pending.files}
      reason={pending.reason}
      applyNote={pending.applyNote ?? applyNoteFor(pending.files.map((f) => f.key), runningTerminals)}
      applyLabel={pending.applyLabel}
      busy={busy}
      error={error}
      onCancel={() => setPending(null)}
      onApply={() => void apply()}
    />
  ) : null;

  return { open, dialog };
}

export function SectionHeader({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-x-3 gap-y-2 flex-wrap min-h-8">
      <div className="flex-1 min-w-0">
        <h2 className="text-[22px] leading-6 font-semibold text-zinc-100 [overflow-wrap:anywhere]">{title}</h2>
        {sub && <p className="text-[14px] text-zinc-400 mt-1 [overflow-wrap:anywhere]">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

export function Btn({ children, onClick, kind = 'default', disabled, label, testId }: { children: ReactNode; onClick?: () => void; kind?: 'default' | 'primary' | 'danger' | 'ghost'; disabled?: boolean; label?: string; testId?: string }) {
  return (
    <button aria-label={label} data-testid={testId} onClick={onClick} disabled={disabled} className={`btn btn-${kind}`}>
      {children}
    </button>
  );
}

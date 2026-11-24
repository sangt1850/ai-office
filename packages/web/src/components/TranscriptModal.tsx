import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '../api/client';
import type { Task } from '@ai-office/shared';

interface TaskEvent {
  id: string;
  type: string;
  payload: unknown;
  at: string;
}

interface Props {
  task: Task;
  onClose: () => void;
}

const TOOL_ICONS: Record<string, string> = {
  Bash:    '>_',
  Read:    '📄',
  Write:   '✎',
  Edit:    '✎',
  Grep:    '🔍',
  Glob:    '🔎',
  WebFetch:'🌐',
  WebSearch:'🔍',
};

function toolIcon(name: string): string {
  return TOOL_ICONS[name] ?? '⚙';
}

function relativeTime(start: string | null, eventAt: string): string {
  if (!start) return '';
  const diffMs = new Date(eventAt).getTime() - new Date(start).getTime();
  if (diffMs < 0) return '+0:00';
  const totalSecs = Math.floor(diffMs / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `+${mins}:${String(secs).padStart(2, '0')}`;
}

function extractToolName(payload: unknown): string {
  if (payload && typeof payload === 'object' && 'name' in payload) {
    return String((payload as Record<string, unknown>).name);
  }
  return 'Tool';
}

function extractInputPreview(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const p = payload as Record<string, unknown>;
  const input = p.input ?? p.command ?? p.query ?? p.file_path ?? p.pattern ?? '';
  if (typeof input === 'string') return input.slice(0, 80);
  try { return JSON.stringify(input).slice(0, 80); } catch { return ''; }
}

function extractContentPreview(payload: unknown): string {
  if (typeof payload === 'string') return payload.slice(0, 120);
  if (!payload || typeof payload !== 'object') return '';
  const p = payload as Record<string, unknown>;
  const text = p.text ?? p.content ?? p.output ?? '';
  if (typeof text === 'string') return text.slice(0, 120);
  try { return JSON.stringify(payload).slice(0, 120); } catch { return ''; }
}

function formatJson(value: unknown): string {
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function isRunningStatus(status: string): boolean {
  return status === 'running' || status === 'waiting' || status === 'checking' || status === 'preparing';
}

export function TranscriptModal({ task, onClose }: Props) {
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [copiedSide, setCopiedSide] = useState<'input' | 'result' | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchEvents = useCallback(async () => {
    try {
      const data = await api<TaskEvent[]>(`/api/tasks/${task.id}/events`);
      setEvents(Array.isArray(data) ? data : []);
    } catch {
      // ignore
    }
  }, [task.id]);

  useEffect(() => {
    fetchEvents();
    if (isRunningStatus(task.status)) {
      pollRef.current = setInterval(fetchEvents, 2000);
    }
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [fetchEvents, task.status]);

  // Auto-scroll to bottom when running
  useEffect(() => {
    if (isRunningStatus(task.status) && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [events, task.status]);

  // Close on Escape
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filtered = events.filter((ev) => {
    if (!search) return true;
    const lc = search.toLowerCase();
    if (ev.type.toLowerCase().includes(lc)) return true;
    const preview = extractContentPreview(ev.payload).toLowerCase();
    if (preview.includes(lc)) return true;
    if (ev.type === 'tool_use') {
      const name = extractToolName(ev.payload).toLowerCase();
      if (name.includes(lc)) return true;
    }
    return false;
  });

  const selectedEvent = selectedIdx !== null ? filtered[selectedIdx] : null;

  function copyText(text: string, side: 'input' | 'result') {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedSide(side);
      setTimeout(() => setCopiedSide(null), 1500);
    }).catch(() => {});
  }

  const statusColors: Record<string, string> = {
    running:   'text-amber-500',
    waiting:   'text-amber-500',
    checking:  'text-amber-500',
    review:    'text-green-600',
    done:      'text-blue-600',
    failed:    'text-red-600',
    cancelled: 'text-zinc-400',
    queued:    'text-zinc-400',
    preparing: 'text-zinc-400',
    reverted:  'text-zinc-500',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl w-[900px] max-w-[95vw] h-[600px] max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-zinc-800 shrink-0">
          <span className={`text-[13px] font-semibold ${statusColors[task.status] ?? 'text-zinc-500'}`}>
            ● {task.status === 'running' ? '실행 중' : task.status === 'done' ? '완료' : task.status}
          </span>
          <span className="text-[13px] text-zinc-500 font-mono">
            {task.unitId?.slice(0, 8)}
          </span>
          <span className="text-[13px] text-zinc-500">
            {task.source === 'orch' ? '오케스트레이터 위임' : '직접 실행'}
          </span>
          <div className="flex-1" />
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 hover:bg-zinc-700 hover:text-zinc-200 transition-colors text-[16px]"
            aria-label="닫기"
          >
            ✕
          </button>
        </div>

        {/* Search bar */}
        <div className="flex items-center gap-3 px-4 py-2 border-b border-zinc-800 shrink-0">
          <input
            type="text"
            placeholder="🔍 검색…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setSelectedIdx(null); }}
            className="flex-1 text-[13px] outline-none placeholder-zinc-500 bg-transparent text-zinc-200"
          />
          <span className="text-[13px] text-zinc-500">
            {filtered.length}개 이벤트
          </span>
        </div>

        {/* Body */}
        <div className="flex flex-1 overflow-hidden">
          {/* Left: event list */}
          <div ref={listRef} className="w-[340px] shrink-0 overflow-y-auto border-r border-zinc-800">
            {filtered.length === 0 && (
              <div className="text-[13px] text-zinc-500 text-center py-10">
                이벤트가 없습니다
              </div>
            )}
            {filtered.map((ev, i) => {
              const isSelected = selectedIdx === i;
              const isText = ev.type === 'text' || ev.type === 'assistant_text';
              const isToolUse = ev.type === 'tool_use';
              const isToolResult = ev.type === 'tool_result';
              const toolName = isToolUse ? extractToolName(ev.payload) : '';

              return (
                <button
                  key={ev.id}
                  onClick={() => setSelectedIdx(i)}
                  className={`w-full text-left px-3 py-2 border-b border-zinc-800 transition-colors
                    ${isSelected ? 'bg-zinc-700 border-l-2 border-l-blue-500' : 'hover:bg-zinc-800'}`}
                >
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="text-[13px] font-mono text-zinc-500 shrink-0">
                      {relativeTime(task.startedAt, ev.at)}
                    </span>
                    {isText && (
                      <span className="w-1.5 h-full bg-green-500 rounded-full shrink-0" />
                    )}
                    {isToolUse && (
                      <span className="text-[13px] text-zinc-400 shrink-0">
                        {toolIcon(toolName)}
                      </span>
                    )}
                    {isToolResult && (
                      <span className="text-[13px] text-zinc-500 shrink-0">↩</span>
                    )}
                    <span className={`text-[13px] font-medium truncate
                      ${isText ? 'text-green-400' : isToolUse ? 'text-zinc-200' : 'text-zinc-400'}`}
                    >
                      {isToolUse ? toolName : isToolResult ? '결과' : ev.type}
                    </span>
                  </div>
                  <div className="text-[13px] text-zinc-500 font-mono truncate pl-[52px]">
                    {isToolUse
                      ? extractInputPreview(
                          (ev.payload as Record<string, unknown>)?.input ?? ev.payload
                        )
                      : extractContentPreview(ev.payload)}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right: detail */}
          <div className="flex-1 overflow-y-auto p-4">
            {!selectedEvent ? (
              <div className="text-[13px] text-zinc-500 text-center py-16">
                이벤트를 선택하세요
              </div>
            ) : selectedEvent.type === 'tool_use' ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-zinc-500 uppercase tracking-wider">INPUT</span>
                  <button
                    onClick={() => copyText(formatJson((selectedEvent.payload as Record<string, unknown>)?.input ?? selectedEvent.payload), 'input')}
                    className="text-[13px] text-zinc-500 hover:text-zinc-200 px-2 py-0.5 rounded hover:bg-zinc-700 transition-colors"
                  >
                    {copiedSide === 'input' ? '복사됨' : '복사'}
                  </button>
                </div>
                <pre className="text-[13px] font-mono bg-zinc-800 border border-zinc-700 rounded-lg p-3 overflow-auto max-h-[200px] whitespace-pre-wrap break-all text-zinc-300">
                  {formatJson((selectedEvent.payload as Record<string, unknown>)?.input ?? selectedEvent.payload)}
                </pre>
              </div>
            ) : selectedEvent.type === 'tool_result' ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-zinc-500 uppercase tracking-wider">RESULT</span>
                  <button
                    onClick={() => copyText(extractContentPreview(selectedEvent.payload), 'result')}
                    className="text-[13px] text-zinc-500 hover:text-zinc-200 px-2 py-0.5 rounded hover:bg-zinc-700 transition-colors"
                  >
                    {copiedSide === 'result' ? '복사됨' : '복사'}
                  </button>
                </div>
                <pre className="text-[13px] font-mono bg-zinc-800 border border-zinc-700 rounded-lg p-3 overflow-auto max-h-[300px] whitespace-pre-wrap break-all text-zinc-300">
                  {typeof selectedEvent.payload === 'string'
                    ? selectedEvent.payload
                    : formatJson(selectedEvent.payload)}
                </pre>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-zinc-500 uppercase tracking-wider">
                    {selectedEvent.type.toUpperCase()}
                  </span>
                  <button
                    onClick={() => copyText(extractContentPreview(selectedEvent.payload), 'input')}
                    className="text-[13px] text-zinc-500 hover:text-zinc-200 px-2 py-0.5 rounded hover:bg-zinc-700 transition-colors"
                  >
                    {copiedSide === 'input' ? '복사됨' : '복사'}
                  </button>
                </div>
                <div className="text-[13px] text-zinc-300 whitespace-pre-wrap leading-relaxed">
                  {typeof selectedEvent.payload === 'string'
                    ? selectedEvent.payload
                    : extractContentPreview(selectedEvent.payload)}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

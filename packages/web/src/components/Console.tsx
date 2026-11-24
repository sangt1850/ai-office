import { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../api/client';
import { useAppStore } from '../stores/app';
import { TaskChip } from './TaskChip';
import type { Message, Task, Unit } from '@ai-office/shared';
import type { WsEvent } from '../hooks/useWs';

// ── Tool icon map ──────────────────────────────────────────────────────────────

const TOOL_ICONS: Record<string, string> = {
  delegate:     '📋',
  ask:          '❓',
  list_units:   '📂',
  status:       '📊',
  read_shared:  '📖',
  write_shared: '✏️',
  message:      '💬',
  cancel:       '🚫',
};

function toolIcon(tool: string): string {
  return TOOL_ICONS[tool] ?? '🔧';
}

// ── Simple inline markdown renderer ───────────────────────────────────────────

function renderInlineMarkdown(text: string): React.ReactNode[] {
  // Split on **bold** and `code`
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="bg-zinc-800 text-zinc-300 px-1 py-0.5 rounded text-[13px] font-mono">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function OrchText({ content }: { content: string }) {
  const lines = content.split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // Code block
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? '').startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i++;
      }
      nodes.push(
        <pre key={i} className="bg-zinc-800 border border-zinc-700 rounded-lg p-3 my-2 text-[13px] font-mono overflow-auto text-zinc-300">
          {lang && <span className="text-[13px] text-zinc-500 block mb-1">{lang}</span>}
          {codeLines.join('\n')}
        </pre>
      );
      i++;
      continue;
    }

    // Bullet list item
    if (line.startsWith('- ') || line.startsWith('* ')) {
      const bullets: string[] = [];
      while (i < lines.length && ((lines[i] ?? '').startsWith('- ') || (lines[i] ?? '').startsWith('* '))) {
        bullets.push((lines[i] ?? '').slice(2));
        i++;
      }
      nodes.push(
        <ul key={i} className="list-disc list-inside space-y-0.5 my-1 text-[14px] text-zinc-300">
          {bullets.map((b, bi) => (
            <li key={bi}>{renderInlineMarkdown(b)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Empty line → paragraph break
    if (line.trim() === '') {
      nodes.push(<div key={i} className="h-2" />);
      i++;
      continue;
    }

    // Normal line
    nodes.push(
      <p key={i} className="text-[14px] text-zinc-300 leading-relaxed">
        {renderInlineMarkdown(line)}
      </p>
    );
    i++;
  }

  return <div className="space-y-0.5">{nodes}</div>;
}

// ── Steps collapsible ──────────────────────────────────────────────────────────

interface StepListProps {
  steps: Array<{ tool: string; input: string; at: string }>;
}

function StepList({ steps }: StepListProps) {
  const [expanded, setExpanded] = useState(false);

  if (steps.length === 0) return null;

  return (
    <div className="mt-1 ml-1">
      <button
        onClick={() => setExpanded((v) => !v)}
        className="text-[13px] text-zinc-500 hover:text-zinc-200 transition-colors flex items-center gap-1"
      >
        <span className="text-[13px]">{expanded ? '▾' : '›'}</span>
        {steps.length}개 단계
      </button>
      {expanded && (
        <div className="mt-1.5 space-y-1 pl-3 border-l border-zinc-700">
          {steps.map((step, i) => (
            <div key={i} className="flex items-start gap-1.5">
              <span className="text-[13px] shrink-0 mt-0.5">{toolIcon(step.tool)}</span>
              <span className="text-[13px] text-zinc-400 font-medium shrink-0">{step.tool}</span>
              <span className="text-[13px] font-mono text-zinc-500 truncate">
                {step.input.slice(0, 60)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Task notification banner ───────────────────────────────────────────────────

interface TaskNotification {
  taskId: string;
  status: 'review' | 'done' | 'failed';
  title: string;
  unitName?: string;
  filesCount?: number;
  added?: number;
  removed?: number;
  errorMsg?: string;
}

function TaskNotificationBanner({
  notif,
  onView,
}: {
  notif: TaskNotification;
  onView: (id: string) => void;
}) {
  const isSuccess = notif.status === 'review' || notif.status === 'done';

  return (
    <div
      className={`w-full flex items-center gap-2 px-4 py-2 text-[13px]
        border-l-4 bg-zinc-800
        ${isSuccess ? 'border-l-green-500' : 'border-l-red-500'}`}
    >
      <span className="shrink-0">{isSuccess ? 'ⓘ' : '⚠'}</span>
      <span className="text-zinc-300 flex-1 min-w-0">
        {isSuccess ? (
          <>
            <span className="font-medium">[작업 완료]</span>{' '}
            <span className="font-mono text-zinc-400">T-{notif.taskId.slice(0, 6)}</span>
            {notif.unitName && <span className="ml-1 text-zinc-400">{notif.unitName}</span>}
            {notif.filesCount !== undefined && (
              <span className="ml-1 text-zinc-500">· {notif.filesCount}개 파일</span>
            )}
            {notif.added !== undefined && (
              <span className="ml-1 text-green-400">+{notif.added}</span>
            )}
            {notif.removed !== undefined && (
              <span className="ml-1 text-red-400">−{notif.removed}</span>
            )}
          </>
        ) : (
          <>
            <span className="font-medium">[작업 실패]</span>{' '}
            <span className="font-mono text-zinc-400">T-{notif.taskId.slice(0, 6)}</span>
            {notif.unitName && <span className="ml-1 text-zinc-400">{notif.unitName}</span>}
            {notif.errorMsg && (
              <span className="ml-1 text-red-400 truncate">· {notif.errorMsg}</span>
            )}
          </>
        )}
      </span>
      <button
        onClick={() => onView(notif.taskId)}
        className="shrink-0 text-blue-400 hover:text-blue-200 transition-colors font-medium"
      >
        [보기]
      </button>
    </div>
  );
}

// ── Streaming bubble ───────────────────────────────────────────────────────────

interface StreamingBubbleProps {
  text: string;
  steps: Array<{ tool: string; input: string; at: string }>;
  streaming: boolean;
}

function StreamingBubble({ text, steps, streaming }: StreamingBubbleProps) {
  if (!streaming && !text && steps.length === 0) return null;

  return (
    <div className="flex justify-start">
      <div className="max-w-[85%] space-y-1">
        {/* Steps shown above the streaming text */}
        <StepList steps={steps} />

        {(text || streaming) && (
          <div className="text-[14px] text-zinc-300">
            <OrchText content={text} />
            {streaming && (
              <span className="inline-block w-[2px] h-[1em] bg-zinc-400 ml-0.5 align-text-bottom animate-pulse" />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

interface Props {
  units: Unit[];
  onTaskEvent?: (taskId: string) => void;
  wsEvent?: WsEvent | null;
}

export function Console({ units, onTaskEvent, wsEvent }: Props) {
  const {
    currentThreadId,
    focus,
    setFocus,
    setSelectedTask,
    orchStreaming,
    orchStreamText,
    orchSteps,
    appendOrchDelta,
    addOrchStep,
    resetOrchStream,
  } = useAppStore();

  const [messages, setMessages] = useState<Message[]>([]);
  const [tasks, setTasks] = useState<Map<string, Task>>(new Map());
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [notifications, setNotifications] = useState<TaskNotification[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const unitMap = new Map(units.map((u) => [u.id, u]));

  const loadMessages = useCallback(async () => {
    if (!currentThreadId) return;
    try {
      const result = await api<{ messages: Message[]; nextCursor: string | null } | Message[]>(`/api/threads/${currentThreadId}/messages`);
      const msgs = Array.isArray(result) ? result : result.messages;
      setMessages(msgs ?? []);
    } catch {
      // ignore
    }
  }, [currentThreadId]);

  useEffect(() => {
    setMessages([]);
    setNotifications([]);
    resetOrchStream();
    loadMessages();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentThreadId, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, orchStreamText, orchSteps]);

  // Handle incoming WS events from parent
  useEffect(() => {
    if (!wsEvent) return;
    const ev = wsEvent;

    if (ev.type === 'orch.delta') {
      if (ev.threadId === currentThreadId && typeof ev.text === 'string') {
        appendOrchDelta(ev.text);
      }
    } else if (ev.type === 'orch.step') {
      if (ev.threadId === currentThreadId) {
        const inputStr =
          typeof ev.input === 'string'
            ? ev.input
            : ev.input != null
              ? JSON.stringify(ev.input)
              : '';
        addOrchStep({
          tool: typeof ev.tool === 'string' ? ev.tool : 'unknown',
          input: inputStr,
          at: typeof ev.at === 'string' ? ev.at : new Date().toISOString(),
        });
      }
    } else if (ev.type === 'orch.done') {
      if (ev.threadId === currentThreadId) {
        // Finalize — message.created will arrive separately to add to messages list
        resetOrchStream();
      }
    } else if (ev.type === 'message.created') {
      // A new orch message arrived — add to messages list
      const msg = ev.payload as Message | undefined;
      if (msg && msg.threadId === currentThreadId) {
        setMessages((prev) => {
          // Avoid duplicates
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
      }
    } else if (ev.type === 'task.updated') {
      const task = ev.payload as Task | undefined;
      if (task) {
        setTasks((prev) => {
          const next = new Map(prev);
          next.set(task.id, task);
          return next;
        });
        onTaskEvent?.(task.id);

        // Show notification for terminal states
        if (task.status === 'review' || task.status === 'done' || task.status === 'failed') {
          const unitName = task.unitId ? unitMap.get(task.unitId)?.name : undefined;
          setNotifications((prev) => {
            // Replace existing notif for same task
            const filtered = prev.filter((n) => n.taskId !== task.id);
            const notif: TaskNotification = {
              taskId: task.id,
              status: task.status as 'review' | 'done' | 'failed',
              title: task.title,
              unitName,
            };
            return [...filtered, notif];
          });
        }
      }
    }
  // unitMap is recreated every render; we only care about the keys — deps are stable
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsEvent]);

  // Auto-resize textarea
  function handleTextChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setText(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }

  async function handleSend() {
    if (!text.trim() || !currentThreadId || sending) return;
    const payload = text.trim();
    setText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    setSending(true);
    // Reset orch stream before new turn
    resetOrchStream();
    try {
      const result = await api<{ message?: Message; tasks?: Task[]; taskIds?: string[]; status?: string }>(
        `/api/threads/${currentThreadId}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({ text: payload, focus: focus === 'all' ? undefined : focus }),
        }
      );
      if (result.message) {
        setMessages((prev) => [...prev, result.message!]);
      }
      if (result.tasks) {
        setTasks((prev) => {
          const next = new Map(prev);
          for (const t of result.tasks!) next.set(t.id, t);
          return next;
        });
      }
      // Add user message to local list (server already saved it, but we need it locally)
      if (!result.message || result.status === 'orch_started') {
        // For orch route, user message comes via WS; add locally for immediate display
        setMessages((prev) => {
          if (prev.some(m => m.role === 'user' && m.content === payload)) return prev;
          return [...prev, { id: `local-${Date.now()}`, threadId: currentThreadId!, role: 'user', content: payload, refs: null, at: new Date().toISOString() }];
        });
      }
    } catch {
      setText(payload);
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      handleSend();
    }
  }

  if (!currentThreadId) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <p className="text-[14px] text-zinc-400">
          위에서 대화를 선택하거나 새로 만드세요
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden">
      {/* Task notifications (full-width banners) */}
      {notifications.length > 0 && (
        <div className="shrink-0 divide-y divide-zinc-700">
          {notifications.map((n) => (
            <TaskNotificationBanner
              key={n.taskId}
              notif={n}
              onView={(id) => setSelectedTask(id)}
            />
          ))}
        </div>
      )}

      {/* Message list */}
      <div className="flex-1 overflow-y-auto py-6">
        <div className="max-w-[860px] mx-auto px-4 space-y-4">
          {messages.length === 0 && !orchStreaming && (
            <div className="text-center py-16 text-[14px] text-zinc-400">
              무엇을 도와드릴까요?
            </div>
          )}

          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[75%] px-4 py-2.5 rounded-2xl bg-zinc-700 text-[14px] text-zinc-100 whitespace-pre-wrap">
                    {msg.content}
                  </div>
                </div>
              );
            }

            // Parse task references from orch messages
            const taskRefs = parseTaskRefs(msg.content);

            if (taskRefs.length > 0) {
              return (
                <div key={msg.id} className="space-y-2">
                  {msg.content && !taskRefs.every((r) => msg.content.includes(r)) && (
                    <div className="text-[14px] text-zinc-300 whitespace-pre-wrap">
                      {stripTaskRefs(msg.content)}
                    </div>
                  )}
                  {taskRefs.map((tid) => {
                    const task = tasks.get(tid);
                    if (!task) return null;
                    return (
                      <TaskChip
                        key={tid}
                        task={task}
                        unitName={task.unitId ? unitMap.get(task.unitId)?.name : undefined}
                        onClick={() => setSelectedTask(tid)}
                      />
                    );
                  })}
                </div>
              );
            }

            if (msg.role === 'orch') {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="max-w-[85%]">
                    <OrchText content={msg.content} />
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex justify-start">
                <div className="max-w-[85%]">
                  {msg.role === 'system' && (
                    <span className="text-[13px] text-zinc-500 uppercase tracking-wider mr-2">
                      시스템
                    </span>
                  )}
                  <span className="text-[14px] text-zinc-300 whitespace-pre-wrap">
                    {msg.content}
                  </span>
                </div>
              </div>
            );
          })}

          {/* Live streaming bubble */}
          <StreamingBubble
            text={orchStreamText}
            steps={orchSteps}
            streaming={orchStreaming}
          />

          {/* Inline task chips for active tasks */}
          {Array.from(tasks.values())
            .filter((t) => t.status === 'running' || t.status === 'waiting' || t.status === 'checking')
            .map((task) => (
              <TaskChip
                key={task.id}
                task={task}
                unitName={unitMap.get(task.unitId)?.name}
                onClick={() => setSelectedTask(task.id)}
              />
            ))}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t border-zinc-800 p-4 shrink-0">
        <div className="max-w-[860px] mx-auto">
          <div className="border border-zinc-700 rounded-xl p-3 flex items-end gap-2 focus-within:border-zinc-500 transition-colors bg-zinc-800">
            <textarea
              ref={textareaRef}
              value={text}
              onChange={handleTextChange}
              onKeyDown={handleKeyDown}
              placeholder="메시지를 입력하세요… (Ctrl+Enter로 전송)"
              rows={1}
              className="flex-1 resize-none outline-none text-[14px] text-zinc-100 placeholder-zinc-500 min-h-[36px] max-h-[120px] leading-6 bg-transparent"
            />

            <div className="flex items-center gap-2 shrink-0">
              {/* Focus selector */}
              <select
                value={focus}
                onChange={(e) => setFocus(e.target.value)}
                className="text-[13px] text-zinc-400 border border-zinc-700 rounded-md px-2 py-1 outline-none bg-zinc-800 hover:border-zinc-500 cursor-pointer transition-colors"
              >
                <option value="all">◎ 전체</option>
                {units.map((u) => (
                  <option key={u.id} value={u.name}>
                    {u.name}
                  </option>
                ))}
              </select>

              <button
                onClick={handleSend}
                disabled={sending || !text.trim()}
                className="px-3 py-1.5 rounded-md bg-zinc-700 text-zinc-100 text-[13px] font-medium
                  hover:bg-zinc-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {sending ? '…' : '전송'}
              </button>
            </div>
          </div>

          <p className="mt-1.5 text-[13px] text-zinc-500 text-right">
            Ctrl+Enter로 전송
          </p>
        </div>
      </div>
    </div>
  );
}

function parseTaskRefs(content: string): string[] {
  const matches = content.match(/\[task:([a-zA-Z0-9-]+)\]/g);
  if (!matches) return [];
  return matches.map((m) => m.slice(6, -1));
}

function stripTaskRefs(content: string): string {
  return content.replace(/\[task:[a-zA-Z0-9-]+\]/g, '').trim();
}

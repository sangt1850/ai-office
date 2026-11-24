import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import { useAppStore } from '../stores/app';
import { TranscriptModal } from './TranscriptModal';
import type { Task } from '@ai-office/shared';

// ── Types ─────────────────────────────────────────────────────────────────────

interface FileDiff {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  diff: string;
}

interface TaskEvent {
  id: string;
  type: string;
  payload: unknown;
  at: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function relTime(iso: string): string {
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 10) return '방금';
  if (diffSec < 60) return `${diffSec}초 전`;
  const m = Math.floor(diffSec / 60);
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

function duration(startedAt: string | null, finishedAt: string | null): string {
  if (!startedAt) return '-';
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const diffSec = Math.floor((end - new Date(startedAt).getTime()) / 1000);
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}초`;
}

function totalTokens(task: Task): string {
  const total = task.tokensIn + task.tokensOut;
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k`;
  return String(total);
}

const STATUS_LABEL: Record<string, string> = {
  queued:    '대기',
  preparing: '준비',
  running:   '실행 중',
  waiting:   '대기 중',
  checking:  '검토 중',
  review:    '리뷰',
  done:      '완료',
  reverted:  '되돌림',
  failed:    '실패',
  cancelled: '취소',
};

const STATUS_COLOR: Record<string, string> = {
  queued:    'text-zinc-400 bg-zinc-700',
  preparing: 'text-zinc-400 bg-zinc-700',
  running:   'text-amber-400 bg-amber-900/40',
  waiting:   'text-amber-400 bg-amber-900/40',
  checking:  'text-amber-400 bg-amber-900/40',
  review:    'text-green-400 bg-green-900/40',
  done:      'text-blue-400 bg-blue-900/40',
  reverted:  'text-zinc-500 bg-zinc-700',
  failed:    'text-red-400 bg-red-900/40',
  cancelled: 'text-zinc-400 bg-zinc-700',
};

function isRunning(status: string): boolean {
  return status === 'running' || status === 'waiting' || status === 'checking' || status === 'preparing';
}

function diffStats(diffs: FileDiff[]): { added: number; removed: number } {
  let added = 0, removed = 0;
  for (const f of diffs) {
    for (const line of f.diff.split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) added++;
      if (line.startsWith('-') && !line.startsWith('---')) removed++;
    }
  }
  return { added, removed };
}

function fileStatusBadge(status: FileDiff['status']): { label: string; cls: string } {
  switch (status) {
    case 'added':    return { label: '추가', cls: 'bg-green-900/50 text-green-400' };
    case 'modified': return { label: '수정', cls: 'bg-yellow-900/50 text-yellow-400' };
    case 'deleted':  return { label: '삭제', cls: 'bg-red-900/50 text-red-400' };
  }
}

function eventTypeLabel(type: string, payload: unknown): string {
  if (type === 'tool_use') {
    const name = payload && typeof payload === 'object' && 'name' in payload
      ? String((payload as Record<string, unknown>).name)
      : 'Tool';
    return name;
  }
  if (type === 'text' || type === 'assistant_text') return '텍스트';
  if (type === 'status') return '상태 변경';
  return type;
}

function eventPreview(type: string, payload: unknown): string {
  if (typeof payload === 'string') return payload.slice(0, 100);
  if (!payload || typeof payload !== 'object') return '';
  const p = payload as Record<string, unknown>;
  if (type === 'tool_use') {
    const inp = p.input;
    if (!inp) return '';
    if (typeof inp === 'string') return inp.slice(0, 100);
    try { return JSON.stringify(inp).slice(0, 100); } catch { return ''; }
  }
  const text = p.text ?? p.content ?? p.output ?? '';
  if (typeof text === 'string') return text.slice(0, 100);
  return '';
}

// ── Diff Viewer ───────────────────────────────────────────────────────────────

function DiffViewer({ diff }: { diff: string }) {
  const lines = diff.split('\n');
  return (
    <pre className="text-[13px] font-mono leading-5 overflow-auto h-full p-3 bg-zinc-950 text-zinc-200 rounded-lg">
      {lines.map((line, i) => {
        let cls = 'text-zinc-500';
        if (line.startsWith('+') && !line.startsWith('+++')) cls = 'text-green-400 bg-green-950/40';
        else if (line.startsWith('-') && !line.startsWith('---')) cls = 'text-red-400 bg-red-950/40';
        else if (line.startsWith('@@')) cls = 'text-blue-400';
        else if (line.startsWith('diff') || line.startsWith('index') || line.startsWith('+++') || line.startsWith('---'))
          cls = 'text-zinc-400';
        return (
          <div key={i} className={`${cls} px-1`}>{line || ' '}</div>
        );
      })}
    </pre>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

interface Props {
  taskId: string;
}

export function TaskDetail({ taskId }: Props) {
  const { setSelectedTask } = useAppStore();
  const [task, setTask] = useState<Task | null>(null);
  const [diffs, setDiffs] = useState<FileDiff[]>([]);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);

  // Prompt collapse
  const [promptExpanded, setPromptExpanded] = useState(false);

  // Commit flow
  const [commitMode, setCommitMode] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [committing, setCommitting] = useState(false);
  const [commitResult, setCommitResult] = useState<string | null>(null);

  // Revert confirm
  const [revertConfirm, setRevertConfirm] = useState(false);
  const [reverting, setReverting] = useState(false);

  // Followup
  const [followupText, setFollowupText] = useState('');
  const [followupSending, setFollowupSending] = useState(false);

  // Steer (while running)
  const [steerText, setSteerText] = useState('');
  const [steerSending, setSteerSending] = useState(false);

  // Cancel
  const [cancelling, setCancelling] = useState(false);

  const fetchAll = useCallback(async () => {
    try {
      const [t, d, e] = await Promise.all([
        api<Task>(`/api/tasks/${taskId}`),
        api<FileDiff[]>(`/api/tasks/${taskId}/diff`),
        api<TaskEvent[]>(`/api/tasks/${taskId}/events`),
      ]);
      setTask(t);
      setDiffs(Array.isArray(d) ? d : []);
      setEvents(Array.isArray(e) ? e : []);
      if (!selectedFile && Array.isArray(d) && d.length > 0) setSelectedFile(d[0]?.file ?? null);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [taskId, selectedFile]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // Poll while running
  useEffect(() => {
    if (!task || !isRunning(task.status)) return;
    const id = setInterval(fetchAll, 3000);
    return () => clearInterval(id);
  }, [task, fetchAll]);

  async function handleCommit() {
    if (!task || committing) return;
    setCommitting(true);
    try {
      const res = await api<{ hash: string }>(`/api/tasks/${taskId}/commit`, {
        method: 'POST',
        body: JSON.stringify({ message: commitMsg || undefined }),
      });
      setCommitResult(res.hash);
      setCommitMode(false);
      setCommitMsg('');
    } catch {
      // ignore
    } finally {
      setCommitting(false);
    }
  }

  async function handleRevert() {
    if (!task || reverting) return;
    setReverting(true);
    try {
      await api(`/api/tasks/${taskId}/revert`, { method: 'POST' });
      const updated = await api<Task>(`/api/tasks/${taskId}`);
      setTask(updated);
    } catch {
      // ignore
    } finally {
      setReverting(false);
      setRevertConfirm(false);
    }
  }

  async function handleFollowup() {
    if (!followupText.trim() || followupSending) return;
    setFollowupSending(true);
    try {
      const newTask = await api<Task>(`/api/tasks/${taskId}/followup`, {
        method: 'POST',
        body: JSON.stringify({ text: followupText }),
      });
      setTask(newTask);
      setFollowupText('');
    } catch {
      // ignore
    } finally {
      setFollowupSending(false);
    }
  }

  async function handleSteer() {
    if (!steerText.trim() || steerSending) return;
    setSteerSending(true);
    try {
      await api(`/api/tasks/${taskId}/steer`, {
        method: 'POST',
        body: JSON.stringify({ text: steerText }),
      });
      setSteerText('');
    } catch {
      // ignore
    } finally {
      setSteerSending(false);
    }
  }

  async function handleCancel() {
    if (cancelling) return;
    setCancelling(true);
    try {
      await api(`/api/tasks/${taskId}/cancel`, { method: 'POST' });
      const updated = await api<Task>(`/api/tasks/${taskId}`);
      setTask(updated);
    } catch {
      // ignore
    } finally {
      setCancelling(false);
    }
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <span className="text-[14px] text-zinc-400">불러오는 중…</span>
      </div>
    );
  }

  if (!task) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <span className="text-[14px] text-zinc-400">작업을 찾을 수 없습니다</span>
      </div>
    );
  }

  const selectedDiff = diffs.find((d) => d.file === selectedFile);
  const stats = diffStats(diffs);
  const running = isRunning(task.status);

  return (
    <>
      <div className="flex-1 flex overflow-hidden">
        {/* ── Left / Main ─────────────────────────────────────────── */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Top bar */}
          <div className="flex items-center gap-3 px-4 py-3 border-b border-zinc-800 shrink-0">
            <button
              onClick={() => setSelectedTask(null)}
              className="text-[13px] text-zinc-500 hover:text-zinc-200 transition-colors flex items-center gap-1"
            >
              ← 뒤로
            </button>
            <span className="text-[13px] font-mono text-zinc-500">T-{task.id.slice(0, 6)}</span>
            <span className="text-[16px] font-semibold text-zinc-100 truncate">{task.title}</span>
          </div>

          <div className="flex-1 overflow-y-auto">
            <div className="p-4 space-y-5">
              {/* Prompt */}
              <div className="border border-zinc-700 rounded-lg overflow-hidden">
                <button
                  onClick={() => setPromptExpanded((v) => !v)}
                  className="w-full flex items-center justify-between px-3 py-2 text-[13px] text-zinc-400 hover:bg-zinc-800 transition-colors"
                >
                  <span className="font-medium">프롬프트</span>
                  <span>{promptExpanded ? '▲' : '▼'}</span>
                </button>
                {promptExpanded && (
                  <div className="px-3 pb-3 text-[13px] text-zinc-300 whitespace-pre-wrap leading-relaxed border-t border-zinc-700 bg-zinc-800/50">
                    {task.prompt}
                  </div>
                )}
              </div>

              {/* Changes */}
              {diffs.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-[13px] font-semibold text-zinc-200">변경사항</span>
                    <span className="text-[13px] text-zinc-500">{diffs.length}개 파일</span>
                    <span className="text-[13px] text-green-400">+{stats.added}</span>
                    <span className="text-[13px] text-red-400">−{stats.removed}</span>
                  </div>
                  <div className="border border-zinc-700 rounded-lg overflow-hidden h-[280px] flex">
                    {/* File list */}
                    <div className="w-[180px] shrink-0 border-r border-zinc-700 overflow-y-auto bg-zinc-900">
                      {diffs.map((f) => {
                        const badge = fileStatusBadge(f.status);
                        return (
                          <button
                            key={f.file}
                            onClick={() => setSelectedFile(f.file)}
                            className={`w-full text-left px-2 py-1.5 flex items-center gap-1.5 transition-colors
                              ${selectedFile === f.file ? 'bg-zinc-700' : 'hover:bg-zinc-800'}`}
                          >
                            <span className={`text-[13px] px-1 py-0.5 rounded font-medium shrink-0 ${badge.cls}`}>
                              {badge.label}
                            </span>
                            <span className="text-[13px] font-mono text-zinc-300 truncate" title={f.file}>
                              {f.file.split('/').pop()}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {/* Diff viewer */}
                    <div className="flex-1 overflow-hidden">
                      {selectedDiff
                        ? <DiffViewer diff={selectedDiff.diff} />
                        : (
                          <div className="flex items-center justify-center h-full text-[13px] text-zinc-500">
                            파일을 선택하세요
                          </div>
                        )
                      }
                    </div>
                  </div>
                </div>
              )}

              {/* Activity */}
              {events.length > 0 && (
                <div>
                  <div className="text-[13px] font-semibold text-zinc-200 mb-2">활동</div>
                  <div className="space-y-1">
                    {events.slice(-20).map((ev) => (
                      <div key={ev.id} className="flex items-start gap-2 text-[13px]">
                        <span className="text-[13px] text-zinc-500 font-mono shrink-0 mt-0.5 w-16">
                          {relTime(ev.at)}
                        </span>
                        <span className="shrink-0 text-zinc-500">
                          {ev.type === 'tool_use' ? '⚙' : ev.type === 'text' ? '●' : '◎'}
                        </span>
                        <div className="flex-1 min-w-0">
                          <span className="text-zinc-400 font-medium mr-1">
                            {eventTypeLabel(ev.type, ev.payload)}
                          </span>
                          <span className="text-zinc-500 truncate block">
                            {eventPreview(ev.type, ev.payload)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Steer / Cancel (while running) */}
              {running && (
                <div className="space-y-2">
                  <div className="text-[13px] font-semibold text-zinc-200">방향 수정</div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={steerText}
                      onChange={(e) => setSteerText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleSteer(); }}
                      placeholder="실행 중인 에이전트에게 지시 보내기…"
                      className="flex-1 text-[13px] text-zinc-100 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 outline-none focus:border-zinc-500 transition-colors placeholder-zinc-500"
                    />
                    <button
                      onClick={handleSteer}
                      disabled={!steerText.trim() || steerSending}
                      className="px-3 py-2 rounded-lg bg-amber-500 text-white text-[13px] font-medium
                        hover:bg-amber-600 disabled:opacity-40 transition-colors"
                    >
                      {steerSending ? '…' : '전송'}
                    </button>
                    <button
                      onClick={handleCancel}
                      disabled={cancelling}
                      className="px-3 py-2 rounded-lg bg-red-500 text-white text-[13px] font-medium
                        hover:bg-red-600 disabled:opacity-40 transition-colors"
                    >
                      {cancelling ? '…' : '중지'}
                    </button>
                  </div>
                </div>
              )}

              {/* Followup */}
              {!running && (
                <div className="space-y-2">
                  <div className="text-[13px] font-semibold text-zinc-200">후속 지시</div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={followupText}
                      onChange={(e) => setFollowupText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleFollowup(); }}
                      placeholder="후속 지시를 입력하세요…"
                      className="flex-1 text-[13px] text-zinc-100 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 outline-none focus:border-zinc-500 transition-colors placeholder-zinc-500"
                    />
                    <button
                      onClick={handleFollowup}
                      disabled={!followupText.trim() || followupSending}
                      className="px-3 py-2 rounded-lg bg-zinc-700 text-zinc-100 text-[13px] font-medium
                        hover:bg-zinc-600 disabled:opacity-40 transition-colors"
                    >
                      {followupSending ? '…' : '↑'}
                    </button>
                  </div>
                </div>
              )}

              {/* Commit / Revert buttons */}
              {!running && diffs.length > 0 && (
                <div className="space-y-2">
                  {commitResult && (
                    <div className="text-[13px] text-green-400 bg-green-900/30 border border-green-800 rounded-lg px-3 py-2">
                      커밋 완료: <code className="font-mono">{commitResult.slice(0, 8)}</code>
                    </div>
                  )}
                  {commitMode ? (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleCommit(); }}
                        placeholder="커밋 메시지 (선택 사항)"
                        className="flex-1 text-[13px] text-zinc-100 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 outline-none focus:border-zinc-500 transition-colors placeholder-zinc-500"
                        autoFocus
                      />
                      <button
                        onClick={handleCommit}
                        disabled={committing}
                        className="px-3 py-2 rounded-lg bg-blue-600 text-white text-[13px] font-medium
                          hover:bg-blue-500 disabled:opacity-40 transition-colors"
                      >
                        {committing ? '…' : '확인'}
                      </button>
                      <button
                        onClick={() => setCommitMode(false)}
                        className="px-3 py-2 rounded-lg border border-zinc-700 text-zinc-400 text-[13px] hover:bg-zinc-800 transition-colors"
                      >
                        취소
                      </button>
                    </div>
                  ) : revertConfirm ? (
                    <div className="flex items-center gap-2 bg-red-900/30 border border-red-800 rounded-lg px-3 py-2">
                      <span className="flex-1 text-[13px] text-red-300">변경사항을 모두 되돌리겠습니까?</span>
                      <button
                        onClick={handleRevert}
                        disabled={reverting}
                        className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-[13px] font-medium
                          hover:bg-red-500 disabled:opacity-40 transition-colors"
                      >
                        {reverting ? '…' : '되돌리기'}
                      </button>
                      <button
                        onClick={() => setRevertConfirm(false)}
                        className="px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-400 text-[13px] hover:bg-zinc-800 transition-colors"
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <button
                        onClick={() => setCommitMode(true)}
                        className="px-4 py-2 rounded-lg bg-zinc-700 text-zinc-100 text-[13px] font-medium
                          hover:bg-zinc-600 transition-colors"
                      >
                        커밋
                      </button>
                      <button
                        onClick={() => setRevertConfirm(true)}
                        className="px-4 py-2 rounded-lg border border-zinc-700 text-zinc-300 text-[13px] font-medium
                          hover:bg-zinc-800 transition-colors"
                      >
                        되돌리기
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ── Right: Properties Panel ──────────────────────────────── */}
        <div className="w-[200px] shrink-0 border-l border-zinc-800 p-3 overflow-y-auto bg-zinc-950">
          <div className="text-[13px] font-semibold text-zinc-500 uppercase tracking-wider mb-3">속성</div>

          <div className="space-y-2.5">
            <PropRow label="상태">
              <span className={`text-[13px] font-medium px-1.5 py-0.5 rounded ${STATUS_COLOR[task.status] ?? 'text-zinc-500 bg-zinc-700'}`}>
                {STATUS_LABEL[task.status] ?? task.status}
              </span>
            </PropRow>
            <PropRow label="에이전트">
              <span className="text-[13px] font-mono text-zinc-400 truncate">{task.unitId.slice(0, 8)}</span>
            </PropRow>
            <PropRow label="출처">
              <span className="text-[13px] text-zinc-400">{task.source === 'orch' ? '오케스트레이터' : '직접'}</span>
            </PropRow>
            <PropRow label="토큰">
              <span className="text-[13px] text-zinc-400">{totalTokens(task)}</span>
            </PropRow>
            <PropRow label="시간">
              <span className="text-[13px] text-zinc-400">{duration(task.startedAt, task.finishedAt)}</span>
            </PropRow>
          </div>

          <div className="mt-4 border-t border-zinc-800 pt-3">
            <button
              onClick={() => setShowTranscript(true)}
              className="w-full text-left text-[13px] text-zinc-500 hover:text-zinc-200 py-1.5 transition-colors"
            >
              실행 기록 →
            </button>
          </div>
        </div>
      </div>

      {showTranscript && task && (
        <TranscriptModal task={task} onClose={() => setShowTranscript(false)} />
      )}
    </>
  );
}

function PropRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-1">
      <span className="text-[13px] text-zinc-500 shrink-0">{label}</span>
      <div className="min-w-0 flex justify-end">{children}</div>
    </div>
  );
}

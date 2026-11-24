import { useEffect, useState } from 'react';
import type { Task, TaskStatus } from '@ai-office/shared';

interface Props {
  task: Task;
  unitName?: string;
  onClick?: () => void;
}

const STATUS_CONFIG: Record<
  TaskStatus,
  { icon: string; label: string; color: string }
> = {
  queued:    { icon: '○', label: '대기', color: 'text-zinc-400' },
  preparing: { icon: '◔', label: '준비', color: 'text-zinc-400' },
  running:   { icon: '◉', label: '실행 중', color: 'text-amber-500' },
  waiting:   { icon: '◷', label: '대기 중', color: 'text-amber-500' },
  checking:  { icon: '◑', label: '검토 중', color: 'text-amber-500' },
  review:    { icon: '◎', label: '리뷰', color: 'text-green-600' },
  done:      { icon: '●', label: '완료', color: 'text-blue-600' },
  reverted:  { icon: '↩', label: '되돌림', color: 'text-zinc-500' },
  failed:    { icon: '✕', label: '실패', color: 'text-red-600' },
  cancelled: { icon: '⊘', label: '취소', color: 'text-zinc-400' },
};

function useElapsed(startedAt: string | null, finishedAt: string | null, active: boolean) {
  const [elapsed, setElapsed] = useState<string | null>(null);

  useEffect(() => {
    if (!startedAt || !active) {
      setElapsed(null);
      return;
    }
    const start = new Date(startedAt).getTime();
    const update = () => {
      const diff = Date.now() - start;
      const s = Math.floor(diff / 1000);
      const m = Math.floor(s / 60);
      setElapsed(m > 0 ? `${m}m ${s % 60}s` : `${s}s`);
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [startedAt, finishedAt, active]);

  return elapsed;
}

export function TaskChip({ task, unitName, onClick }: Props) {
  const cfg = STATUS_CONFIG[task.status];
  const isActive = task.status === 'running' || task.status === 'waiting' || task.status === 'checking';
  const elapsed = useElapsed(task.startedAt, task.finishedAt, isActive);

  return (
    <button
      onClick={onClick}
      className="w-full text-left border border-zinc-700 rounded-lg px-3 py-2.5 hover:border-zinc-600 hover:bg-zinc-800 transition-colors bg-zinc-800/50"
    >
      <div className="flex items-start gap-2">
        <span className={`text-[14px] mt-0.5 shrink-0 ${cfg.color} ${isActive ? 'animate-pulse' : ''}`}>
          {cfg.icon}
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <span className="text-[13px] font-mono text-zinc-500">
              T-{task.id.slice(0, 6)}
            </span>
            {unitName && (
              <span className="text-[13px] px-1.5 py-0.5 rounded bg-zinc-700 text-zinc-400 font-medium">
                {unitName}
              </span>
            )}
            <span className={`text-[13px] ml-auto ${cfg.color}`}>
              {elapsed ?? cfg.label}
            </span>
          </div>
          <div className="text-[13px] text-zinc-200 font-medium truncate">
            {task.title}
          </div>
          {task.waitReason && (
            <div className="text-[13px] text-amber-500 mt-0.5 truncate">
              {task.waitReason}
            </div>
          )}
          {task.summary && task.status === 'done' && (
            <div className="text-[13px] text-zinc-500 mt-0.5 truncate">
              {task.summary}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

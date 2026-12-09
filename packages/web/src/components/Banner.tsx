import type { ReactNode } from 'react';

const TONES = {
  warn: 'bg-amber-950/40 border-amber-900/60 text-amber-100',
  danger: 'bg-red-950/50 border-red-900/60 text-red-100',
  info: 'bg-sky-950/40 border-sky-900/60 text-sky-100',
} as const;

/** Full-width notice strip (top of a screen). */
export function Banner({ tone = 'warn', children, action, onClose, testId }: {
  tone?: keyof typeof TONES;
  children: ReactNode;
  action?: ReactNode;
  onClose?: () => void;
  testId?: string;
}) {
  return (
    <div className={`flex items-center gap-3 px-4 md:px-6 py-2.5 border-b text-[14px] ${TONES[tone]}`} data-testid={testId} role="status">
      <div className="flex-1 leading-[18px]">{children}</div>
      {action}
      {onClose && (
        <button onClick={onClose} className="text-[13px] opacity-70 hover:opacity-100 shrink-0" aria-label="닫기">닫기</button>
      )}
    </div>
  );
}

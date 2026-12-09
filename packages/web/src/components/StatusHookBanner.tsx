import { useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../api/client';
import { DiffDialog } from './DiffDialog';

/** Shown when the project has no status hook: the sidebar cannot show working/waiting/done. */
export function StatusHookBanner({ project, onChanged }: { project: Project; onChanged(): void }) {
  const [preview, setPreview] = useState<{ file: string; before: string; after: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function openPreview() {
    setError(null);
    try {
      setPreview(await api(`/api/status-hook/preview?projectId=${project.id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function install() {
    setBusy(true);
    try {
      await api(`/api/projects/${project.id}/status-hook`, { method: 'POST' });
      setPreview(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap md:flex-nowrap items-center gap-x-3 gap-y-2 px-4 md:px-6 py-2 bg-amber-950/40 border-b border-amber-900/60 text-[14px] text-amber-100" data-testid="status-hook-banner">
      <span className="flex-1 min-w-[12rem]">상태 보고 훅이 꺼져 있어 작업중·권한대기·완료 상태와 알림이 표시되지 않습니다.</span>
      {error && <span className="text-red-300 text-[13px]">{error}</span>}
      <button onClick={() => void openPreview()} className="btn btn-sm bg-amber-700 hover:bg-amber-600 text-white">켜기</button>
      {preview && (
        <DiffDialog
          title="상태 보고 훅 설치"
          file={preview.file}
          scope="personal"
          before={preview.before}
          after={preview.after}
          reason="작업중·권한대기·완료 상태를 앱에 알리는 훅. 앱 밖에서 claude를 실행하면 아무 일도 하지 않습니다."
          applyLabel="설치"
          busy={busy}
          onCancel={() => setPreview(null)}
          onApply={() => void install()}
        />
      )}
    </div>
  );
}

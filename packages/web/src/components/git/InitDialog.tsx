import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { Dialog, btnPlain, btnPrimary, errText, post } from './common';
import { q } from './types';

/** Make a folder of the project a Git repository: the whole project, or one repository per sub folder (be, fe, mobile ...). */
export function InitDialog({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: () => void }) {
  const [folders, setFolders] = useState<{ rel: string; hasGit: boolean }[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ folders: { rel: string; hasGit: boolean }[] }>(`/api/ops/git/init-candidates?projectId=${q(projectId)}`)
      .then((r) => setFolders(r.folders)).catch((e) => setErr(errText(e)));
  }, [projectId]);

  const toggle = (rel: string) => setPicked((s) => { const n = new Set(s); if (n.has(rel)) n.delete(rel); else n.add(rel); return n; });

  const go = async () => {
    setBusy(true); setErr(null);
    try {
      for (const rel of picked) await post('/api/ops/git/init', { projectId, rel });
      onDone();
    } catch (e) { setErr(errText(e)); setBusy(false); }
  };

  return (
    <Dialog title="Git 저장소 만들기" onClose={onClose} width="max-w-lg" testId="init-dialog">
      <div className="p-4 md:p-6 flex flex-col gap-3 text-[14px] overflow-auto">
        <p className="text-zinc-400 leading-relaxed mb-1">
          프로젝트 전체를 저장소 하나로 쓰려면 <b className="text-zinc-200">(프로젝트 루트)</b>를, be·fe·mobile처럼 폴더마다 따로 쓰려면 그 폴더들을 고르세요.
          루트와 하위 폴더 저장소를 함께 둘 수도 있고, 이 탭에서 저장소를 하나씩 오가며 작업합니다.
        </p>
        {folders?.map((f) => (
          <label key={f.rel} className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md ${f.hasGit ? 'opacity-50' : 'hover:bg-zinc-900'}`}>
            <input type="checkbox" disabled={f.hasGit} checked={picked.has(f.rel)} onChange={() => toggle(f.rel)} />
            <span className="text-zinc-100">{f.rel || '(프로젝트 루트)'}</span>
            {f.hasGit && <span className="text-zinc-400">이미 저장소</span>}
          </label>
        ))}
        {err && <div className="text-red-300" role="alert">{err}</div>}
        <div className="flex gap-2 justify-end pt-2">
          <button className={btnPlain} onClick={onClose}>취소</button>
          <button className={btnPrimary} disabled={busy || picked.size === 0} onClick={() => void go()}>{busy ? '만드는 중…' : `저장소 만들기 (${picked.size})`}</button>
        </div>
      </div>
    </Dialog>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { harnessApi, apiError, type AccountDir, type ComparedFile, type Target } from '../../lib/harness';
import { onWsMessage } from '../../lib/ws';
import { relativeTime } from '../../lib/format';
import { useApply, SectionHeader, Btn } from './common';

const FILES: ComparedFile[] = ['CLAUDE.md', 'settings.json'];

const targetOf = (d: AccountDir): Target => {
  const id = d.accounts.find((a) => a.id)?.id;
  return id ? { accountId: id } : {};
};

/**
 * 계정 비교: login accounts run with their own config dir, so each has its own global CLAUDE.md and
 * settings.json. Shows which folders differ and copies one folder's file over another (diff → approve).
 */
export function AccountsCompare() {
  const [dirs, setDirs] = useState<AccountDir[] | null>(null);
  const [differs, setDiffers] = useState<ComparedFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [writeTarget, setWriteTarget] = useState<Target>({});
  const { open, dialog } = useApply(writeTarget, 0);

  const load = useCallback(() => {
    harnessApi.accountsCompare().then((r) => { setDirs(r.dirs); setDiffers(r.differs); setError(null); }).catch((e) => setError(apiError(e).message));
  }, []);
  useEffect(() => { load(); return onWsMessage((m) => { if (m.type === 'harness.changed') load(); }); }, [load]);

  async function copy(file: ComparedFile, from: AccountDir, to: AccountDir) {
    try {
      const key = `global:${file}`;
      const [src, dst] = await Promise.all([harnessApi.file(targetOf(from), key), harnessApi.file(targetOf(to), key)]);
      setWriteTarget(targetOf(to));
      const name = (d: AccountDir) => d.accounts.map((a) => a.name).join(', ');
      open({
        title: `${file}: ${name(from)} → ${name(to)}`,
        reason: `계정 맞추기: ${name(from)}의 ${file}로`,
        files: [{ key, file: dst.abs, scope: 'global', before: dst.text, after: src.text, text: src.text, expectedHash: dst.hash }],
        onDone: load,
      });
    } catch (e) { setError(apiError(e).message); }
  }

  if (!dirs) return <div className="px-4 md:px-6 py-5 text-[14px] text-zinc-400">{error ?? '불러오는 중…'}</div>;
  const hashes = (f: ComparedFile) => [...new Set(dirs.filter((d) => d.files[f].exists).map((d) => d.files[f].hash))];

  return (
    <div className="h-full overflow-y-auto px-4 md:px-6 py-5 space-y-5">
      <SectionHeader title="계정 비교" sub="로그인 계정은 계정마다 전역 폴더가 따로라 전역 CLAUDE.md와 settings.json도 따로 있습니다(스킬·명령·플러그인은 공유). 내용이 갈라졌는지 보고, 한 계정의 내용으로 맞출 수 있습니다." />
      {error && <p role="alert" className="text-[14px] text-red-300">{error}</p>}
      {differs.length > 0
        ? <p className="px-3 py-2 rounded-lg bg-amber-950/40 border border-amber-900 text-[14px] text-amber-100" data-testid="accounts-differ">계정마다 내용이 다른 파일: {differs.join(', ')}. 같은 색 묶음은 내용이 같습니다.</p>
        : <p className="text-[14px] text-zinc-400" data-testid="accounts-same">모든 계정의 전역 CLAUDE.md와 settings.json이 같습니다.</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-[14px] border-collapse" data-testid="accounts-table">
          <thead>
            <tr className="text-left text-[13px] text-zinc-400 border-b border-zinc-800">
              <th className="py-2 pr-3 font-medium">전역 폴더</th>
              {FILES.map((f) => <th key={f} className="py-2 pr-3 font-medium">{f}</th>)}
            </tr>
          </thead>
          <tbody>
            {dirs.map((d) => (
              <tr key={d.configDir} className="border-b border-zinc-800/60 align-top" data-testid="accounts-row">
                <td className="py-2.5 pr-3">
                  <div className="text-zinc-100">{d.accounts.map((a) => a.name).join(', ')}{d.isDefault ? ' (기본 폴더)' : ''}</div>
                  <div className="font-mono text-[12px] text-zinc-500 break-all">{d.configDir}</div>
                </td>
                {FILES.map((f) => {
                  const st = d.files[f];
                  const group = hashes(f).indexOf(st.hash);
                  const others = dirs.filter((o) => o !== d && o.files[f].exists && o.files[f].hash !== st.hash);
                  return (
                    <td key={f} className="py-2.5 pr-3 space-y-1">
                      {st.exists ? (
                        <>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`badge ${['bg-teal-950 text-teal-200', 'bg-amber-950 text-amber-200', 'bg-violet-950 text-violet-200', 'bg-blue-950 text-blue-200'][group % 4]}`}>묶음 {String.fromCharCode(65 + group)}</span>
                            <span className="text-zinc-300">{st.lines}줄</span>
                            {st.link && <span className="badge bg-zinc-800 text-zinc-300">링크</span>}
                          </div>
                          {st.mtime && <div className="text-[12px] text-zinc-500">수정 {relativeTime(st.mtime)}</div>}
                        </>
                      ) : <span className="text-zinc-500">없음</span>}
                      {others.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {others.map((o) => (
                            <Btn key={o.configDir} kind="ghost" onClick={() => void copy(f, o, d)} testId="accounts-copy">
                              {o.accounts.map((a) => a.name).join(', ')} 내용으로 맞추기
                            </Btn>
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialog}
    </div>
  );
}

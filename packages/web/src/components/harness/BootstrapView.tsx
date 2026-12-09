import { useEffect, useMemo, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../../api/client';
import { apiError, type FileList } from '../../lib/harness';
import { useAppStore } from '../../stores/app';
import { diffLines, withContext } from '../../lib/diff';
import { ScopeBadge } from '../DiffDialog';
import { useApply, Btn, SectionHeader } from './common';
import { AssistPanel } from './AssistPanel';

interface PlanFile { key: string; rel: string; scope: 'team' | 'personal'; exists: boolean; before: string; after: string; hash: string; reason: string; checked: boolean }
interface Plan {
  units: Array<{ name: string; rel: string; stack: string | null }>;
  commands: Array<{ unit: string; label: string; command: string }>;
  files: PlanFile[];
  hooks: { autoCheck: { command: string; exts: string } | null; testGate: string | null };
  mode: 'personal' | 'team';
}

export function BootstrapView({ project, files, reload }: { project: Project; files: FileList; reload(): void }) {
  const openHarness = useAppStore((s) => s.openHarness);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [assist, setAssist] = useState(false);
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>('list');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { open, dialog } = useApply({ projectId: project.id }, files.runningTerminals);

  useEffect(() => {
    api<Plan>(`/api/projects/${project.id}/bootstrap`).then((p) => {
      setPlan(p);
      setChecked(Object.fromEntries(p.files.map((f) => [f.key, f.checked])));
      setDrafts(Object.fromEntries(p.files.map((f) => [f.key, f.after])));
      setSelected(p.files[0]?.key ?? null);
    }).catch((e) => setError(apiError(e).message));
  }, [project.id]);

  const sel = plan?.files.find((f) => f.key === selected) ?? null;
  const preview = useMemo(() => (sel ? withContext(diffLines(sel.before, drafts[sel.key] ?? sel.after), 200) : []), [sel, drafts]);
  const chosen = plan?.files.filter((f) => checked[f.key]) ?? [];

  function apply() {
    if (!chosen.length) return;
    open({
      title: `Bootstrap · 파일 ${chosen.length}개 적용`,
      reason: 'Bootstrap으로 기본 하네스 생성',
      source: 'bootstrap',
      files: chosen.map((f) => ({ key: f.key, file: f.rel, scope: f.scope, before: f.before, after: drafts[f.key] ?? f.after, text: drafts[f.key] ?? f.after, expectedHash: f.hash })),
      onDone: () => { setDone(true); reload(); },
    });
  }

  if (error) return <div role="alert" className="mx-4 md:mx-6 my-5 px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>;
  if (!plan) return <div className="px-4 md:px-6 py-5 text-[14px] text-zinc-400">스캔 중…</div>;

  const step = done ? 3 : 2;
  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0">
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        <div className="shrink-0 px-4 md:px-6 py-5 border-b border-zinc-800">
          <SectionHeader title="Bootstrap · 기본 하네스 만들기" sub={`쓰기 위치: ${plan.mode === 'personal' ? '개인 (CLAUDE.local.md, settings.local.json)' : '팀 (CLAUDE.md, .claude/)'}`}>
            <ol className="flex flex-wrap gap-1.5 text-[13px]" aria-label="단계">
              <li className="inline-flex items-center h-6 px-2.5 rounded-full bg-emerald-950 text-emerald-300">1 스캔 ✓</li>
              <li aria-current={step === 2 ? 'step' : undefined} className={`inline-flex items-center h-6 px-2.5 rounded-full ${step === 2 ? 'bg-blue-950 text-blue-200' : 'bg-emerald-950 text-emerald-300'}`}>2 생성할 파일{step > 2 ? ' ✓' : ''}</li>
              <li aria-current={step === 3 ? 'step' : undefined} className={`inline-flex items-center h-6 px-2.5 rounded-full ${step === 3 ? 'bg-emerald-950 text-emerald-300' : 'bg-zinc-800 text-zinc-400'}`}>3 적용{step === 3 ? ' ✓' : ''}</li>
            </ol>
          </SectionHeader>
        </div>
        {done ? (
          <div className="px-4 md:px-6 py-5 space-y-3" data-testid="bootstrap-done">
            <p className="text-[15px] text-zinc-100">기본 하네스를 만들었습니다.</p>
            <p className="text-[14px] text-zinc-400">다음으로 훅 라이브러리에서 위험 명령 차단, 자동 검사를 켜 보세요.</p>
            <div className="flex flex-wrap gap-2">
              <Btn kind="primary" onClick={() => openHarness('hooks')}>훅 라이브러리로</Btn>
              <Btn onClick={() => openHarness('overview')}>개요로</Btn>
            </div>
          </div>
        ) : (
          <div className="flex flex-col md:flex-row flex-1 min-h-0">
            <section aria-label="생성할 파일" className={`${phonePane === 'detail' ? 'hidden md:block' : ''} flex-1 md:flex-none min-h-0 w-full md:w-[320px] lg:w-[380px] shrink-0 md:border-r border-zinc-800 p-2 overflow-y-auto space-y-0.5`}>
              <div className="card px-3 py-2.5 mb-2 text-[14px] leading-relaxed" data-testid="bootstrap-scan">
                <div className="text-[13px] text-zinc-400 mb-1">스캔 결과</div>
                {plan.units.length === 0 && <div className="text-zinc-400">하위 앱 없음</div>}
                {plan.units.map((u) => <div key={u.name}>{u.rel || '.'} · {u.stack ?? '알 수 없음'}</div>)}
                {plan.commands.length > 0 && <div className="mt-1 text-zinc-400 font-mono text-[13px]">{[...new Set(plan.commands.map((c) => c.command))].join(', ')}</div>}
              </div>
              {plan.files.length === 0 && <p className="px-3 text-[14px] text-zinc-400" data-testid="bootstrap-empty">이미 기본 하네스가 있습니다. 더 만들 파일이 없습니다.</p>}
              {plan.files.map((f) => (
                <div key={f.key} className={`flex gap-2 items-start px-3 py-2.5 rounded-md border ${f.key === selected ? 'bg-slate-800 border-blue-500' : 'border-transparent hover:bg-zinc-900'}`}>
                  <input type="checkbox" aria-label={`${f.rel} 포함`} className="mt-1" checked={!!checked[f.key]} onChange={(e) => setChecked((c) => ({ ...c, [f.key]: e.target.checked }))} />
                  <button className="flex-1 min-w-0 text-left space-y-0.5" onClick={() => { setSelected(f.key); setPhonePane('detail'); }} data-testid="bootstrap-file">
                    <div className="flex items-center gap-2"><span className="font-mono text-[14px] text-zinc-100 break-all">{f.rel}</span><ScopeBadge scope={f.scope} /></div>
                    <div className="text-[13px] text-zinc-400">{f.exists ? '기존 파일에 추가' : '새 파일'} · {f.reason}</div>
                  </button>
                </div>
              ))}
            </section>
            <main className={`${phonePane === 'list' ? 'flex-none md:flex-1' : 'flex-1'} min-w-0 flex flex-col min-h-0`}>
              {sel && (
                <>
                  <div className={`${phonePane === 'list' ? 'hidden md:flex' : 'flex'} shrink-0 flex-wrap items-center gap-2 min-h-12 px-4 md:px-6 py-2 border-b border-zinc-800`}>
                    <button onClick={() => setPhonePane('list')} className="btn btn-sm btn-ghost md:hidden">← 목록</button>
                    <span className="font-mono text-[14px] text-zinc-200 flex-1 min-w-0 break-all">{sel.rel}</span>
                    {drafts[sel.key] !== sel.after && <span className="text-[13px] text-emerald-300">Claude가 다듬음</span>}
                    {!assist && <Btn onClick={() => setAssist(true)}>Claude에게 수정 요청</Btn>}
                  </div>
                  <pre className={`${phonePane === 'list' ? 'hidden md:block' : ''} flex-1 min-h-0 m-0 py-3 font-mono text-[13px] leading-[1.7] bg-sunken overflow-auto`} data-testid="bootstrap-preview">
                    {preview.map((l, i) => l.kind === 'gap' ? <div key={i} className="px-4 md:px-6 text-zinc-500">⋯ {l.count}줄 같음</div>
                      : <div key={i} className={`px-4 md:px-6 whitespace-pre ${l.kind === 'add' ? 'text-emerald-300' : l.kind === 'del' ? 'text-red-300' : 'text-zinc-400'}`}>{l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}</div>)}
                  </pre>
                </>
              )}
              <div className="shrink-0 flex flex-wrap justify-end gap-2 px-4 md:px-6 py-3 border-t border-zinc-800">
                <Btn onClick={() => openHarness('overview')}>취소</Btn>
                <Btn kind="primary" disabled={chosen.length === 0} onClick={apply}>선택한 {chosen.length}개 파일 적용</Btn>
              </div>
            </main>
          </div>
        )}
      </div>
      {assist && sel && !done && (
        <div className="fixed inset-0 z-40 md:static md:z-auto h-dvh md:h-[55%] lg:h-auto w-full lg:w-[360px] shrink-0 min-h-0">
          <AssistPanel
            target={{ projectId: project.id }}
            threadKey={`bootstrap:${project.id}:${sel.key}`}
            fileKey={sel.key}
            draft={drafts[sel.key] ?? sel.after}
            context={`Bootstrap 초안입니다. 스캔: ${plan.units.map((u) => `${u.rel || '.'}(${u.stack ?? '?'})`).join(', ')}. 명령: ${plan.commands.map((c) => c.command).join(', ')}`}
            onDraft={(d) => setDrafts((x) => ({ ...x, [sel.key]: d }))}
            onClose={() => setAssist(false)}
          />
        </div>
      )}
      {dialog}
    </div>
  );
}

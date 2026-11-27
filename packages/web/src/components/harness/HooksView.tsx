import { useCallback, useEffect, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../../api/client';
import { harnessApi, apiError, type FileList } from '../../lib/harness';
import { onWsMessage } from '../../lib/ws';
import { relativeTime, sqliteTime } from '../../lib/format';
import { useAppStore } from '../../stores/app';
import { SectionHeader, useApply, Btn } from './common';

interface LibHook {
  id: 'guard-dangerous' | 'guard-secrets' | 'auto-check' | 'test-gate';
  name: string;
  event: string;
  matcher: string | null;
  description: string;
  needsCommand: boolean;
  installed: boolean;
  command: string;
  exts: string;
  defaultCommand: string;
  defaultExts: string;
  lastFired: string | null;
  firedCount: number;
}

interface HookRow { file: string; event: string; matcher: string | null; command: string }

export function HooksView({ project, files, reload }: { project: Project; files: FileList; reload(): void }) {
  const [lib, setLib] = useState<LibHook[] | null>(null);
  const [rows, setRows] = useState<HookRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cmd, setCmd] = useState<Record<string, string>>({});
  const [exts, setExts] = useState<Record<string, string>>({});
  const openHarness = useAppStore((s) => s.openHarness);
  const { open, dialog } = useApply({ projectId: project.id }, files.runningTerminals);

  const load = useCallback(() => {
    api<LibHook[]>(`/api/projects/${project.id}/hook-library`).then((l) => {
      setLib(l);
      setCmd((prev) => Object.fromEntries(l.map((h) => [h.id, prev[h.id] ?? (h.command || h.defaultCommand)])));
      setExts((prev) => Object.fromEntries(l.map((h) => [h.id, prev[h.id] ?? (h.exts || h.defaultExts)])));
    }).catch((e) => setError(apiError(e).message));
    const keys = ['global:settings.json', 'project:.claude/settings.json', 'project:.claude/settings.local.json'];
    Promise.all(keys.map((k) => harnessApi.file({ projectId: project.id }, k).then((f) => ({ k, f })).catch(() => null))).then((res) => {
      const out: HookRow[] = [];
      for (const r of res) {
        if (!r || !r.f.exists) continue;
        try {
          const d = JSON.parse(r.f.text) as { hooks?: Record<string, Array<{ matcher?: string; hooks?: Array<{ command?: string }> }>> };
          for (const [event, groups] of Object.entries(d.hooks ?? {})) {
            for (const g of Array.isArray(groups) ? groups : []) {
              for (const h of g.hooks ?? []) {
                if ((h.command ?? '').includes('aioffice:')) continue;
                out.push({ file: r.k.replace(/^[a-z]+:/, ''), event, matcher: g.matcher ?? null, command: h.command ?? '' });
              }
            }
          }
        } catch { /* invalid JSON shown in settings */ }
      }
      setRows(out);
    });
  }, [project.id]);

  useEffect(() => { load(); }, [load, files]);
  useEffect(() => onWsMessage((m) => { if (m.type === 'hook.fired' && m['projectId'] === project.id) load(); }), [load, project.id]);

  async function toggle(h: LibHook, enable: boolean) {
    setError(null);
    try {
      const pv = await api<{ key: string; before: string; after: string; hash: string }>(`/api/projects/${project.id}/hook-library/${h.id}/preview`, {
        method: 'POST', body: JSON.stringify({ enabled: enable, command: cmd[h.id], exts: exts[h.id] }),
      });
      open({
        title: `${h.name} ${enable ? (h.installed ? '설정 변경' : '켜기') : '끄기'}`,
        reason: `훅 라이브러리: ${h.name} ${enable ? (h.installed ? '설정 변경' : '켜기') : '끄기'}`,
        source: 'hook-library',
        applyLabel: enable ? '적용' : '끄기',
        files: [{ key: pv.key, file: '.claude/settings.local.json', scope: 'personal', before: pv.before, after: pv.after, text: pv.after, expectedHash: pv.hash }],
        onDone: () => { reload(); load(); },
      });
    } catch (e) {
      setError(apiError(e).message);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-6 space-y-5">
      <SectionHeader title="훅 라이브러리" sub="미리 만든 훅을 이 프로젝트에 켜고 끕니다. 기기마다 다른 경로를 쓰므로 커밋되지 않는 settings.local.json에만 씁니다. 실행 중인 세션에도 바로 반영됩니다." />
      {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{error}</div>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,400px),1fr))] gap-4">
        <article className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-2" data-testid="hook-card-status">
          <div className="flex items-center gap-2"><h3 className="font-semibold text-zinc-100 flex-1">앱 상태 보고</h3><span className="text-[12px] text-zinc-400">{project.statusHook ? '켜짐 (잠김)' : '꺼짐'}</span></div>
          <div className="flex gap-1.5"><span className="font-mono text-[11px] border border-zinc-700 rounded px-1.5 text-zinc-300">여러 시점</span></div>
          <p className="text-[13px] text-zinc-300">사이드바 상태 점과 알림에 쓰입니다. 앱 밖에서 claude를 실행하면 아무것도 하지 않습니다.</p>
        </article>
        {lib?.map((h) => (
          <article key={h.id} className={`bg-zinc-900 border rounded-xl p-4 space-y-2.5 ${h.installed ? 'border-blue-900' : 'border-zinc-800'}`} data-testid={`hook-card-${h.id}`}>
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-zinc-100 flex-1">{h.name}</h3>
              <button
                role="switch"
                aria-checked={h.installed}
                aria-label={`${h.name} ${h.installed ? '끄기' : '켜기'}`}
                onClick={() => void toggle(h, !h.installed)}
                className={`w-[46px] h-[26px] rounded-full p-[3px] flex ${h.installed ? 'justify-end bg-blue-600' : 'justify-start bg-zinc-700'}`}
              ><span className="w-5 h-5 rounded-full bg-white" /></button>
            </div>
            <div className="flex gap-1.5 flex-wrap">
              <span className="font-mono text-[11px] border border-zinc-700 rounded px-1.5 text-zinc-300">{h.event}{h.matcher ? ` · ${h.matcher}` : ''}</span>
              <span className="text-[11px] text-zinc-500">{h.installed ? '켜짐 · settings.local.json' : '꺼짐'}</span>
            </div>
            <p className="text-[13px] text-zinc-300 leading-relaxed">{h.description}</p>
            {h.needsCommand && (
              <div className="space-y-1.5">
                <label className="flex flex-col gap-1 text-[12px] text-zinc-400">실행할 명령
                  <input aria-label={`${h.name} 명령`} value={cmd[h.id] ?? ''} onChange={(e) => setCmd((c) => ({ ...c, [h.id]: e.target.value }))} placeholder={h.defaultCommand || '예: pnpm test'}
                    className="bg-zinc-950 border border-zinc-700 rounded-md px-2.5 py-1.5 font-mono text-[12px] text-zinc-100" />
                </label>
                {h.id === 'auto-check' && (
                  <label className="flex flex-col gap-1 text-[12px] text-zinc-400">대상 확장자 (쉼표, 비우면 전부)
                    <input aria-label={`${h.name} 확장자`} value={exts[h.id] ?? ''} onChange={(e) => setExts((c) => ({ ...c, [h.id]: e.target.value }))} placeholder="ts,tsx"
                      className="bg-zinc-950 border border-zinc-700 rounded-md px-2.5 py-1.5 font-mono text-[12px] text-zinc-100" />
                  </label>
                )}
                {h.installed && (cmd[h.id] !== h.command || (h.id === 'auto-check' && exts[h.id] !== h.exts)) && (
                  <Btn onClick={() => void toggle(h, true)}>명령 바꾸기</Btn>
                )}
              </div>
            )}
            <div className="flex justify-between text-[12px] text-zinc-500 border-t border-zinc-800 pt-2" data-testid={`hook-fired-${h.id}`}>
              <span>{h.firedCount > 0 ? `마지막 발동 ${relativeTime(sqliteTime(h.lastFired ?? ''))} · 총 ${h.firedCount}회` : '발동 기록 없음'}</span>
            </div>
          </article>
        ))}
      </div>

      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="text-[15px] font-semibold text-zinc-100 flex-1">직접 만든 훅</h3>
          <Btn onClick={() => openHarness('settings')}>설정 원문에서 추가</Btn>
        </div>
        <div className="overflow-x-auto border border-zinc-800 rounded-xl">
          <table className="w-full text-[13px] min-w-[640px]">
            <thead><tr className="text-left text-zinc-500 bg-zinc-900"><th className="py-2 px-3 font-medium">이벤트</th><th className="py-2 px-3 font-medium">대상</th><th className="py-2 px-3 font-medium">명령</th><th className="py-2 px-3 font-medium">파일</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-zinc-800" data-testid="hook-row">
                  <td className="py-2 px-3 font-mono text-zinc-200">{r.event}</td>
                  <td className="py-2 px-3 font-mono text-zinc-400">{r.matcher ?? '-'}</td>
                  <td className="py-2 px-3 font-mono text-zinc-300 break-all">{r.command}</td>
                  <td className="py-2 px-3 text-zinc-500">{r.file}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={4} className="py-4 px-3 text-zinc-500">앱 라이브러리 밖의 훅이 없습니다.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {dialog}
    </div>
  );
}

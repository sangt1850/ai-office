import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { onWsMessage } from '../../lib/ws';
import { useAppStore } from '../../stores/app';
import {
  formatBytes, formatUptime, levelClass, ownerText, useOpsWatch,
  type OpsAlert, type Overview, type Sample,
} from '../../lib/ops';
import { Skeleton, SkeletonCard, SkeletonRegion, SkeletonTable } from '../Skeleton';
import { Empty, Meter, PageHeader, Sparkline, StatCard } from './common';

export function DashboardView() {
  useOpsWatch();
  const [ov, setOv] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const setProject = useAppStore((s) => s.setProject);
  const setCurrentView = useAppStore((s) => s.setCurrentView);

  const load = useCallback(() => {
    api<Overview>('/api/ops/overview').then((o) => { setOv(o); setError(null); }).catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    const off = onWsMessage((m) => {
      if (m.type === 'ops.processes' || m.type === 'ops.alert' || m.type.startsWith('project.') || m.type === 'pty.exited') load();
      if (m.type === 'ops.metrics') {
        const s = m['sample'] as Sample;
        setOv((prev) => prev ? { ...prev, latest: s, history: [...prev.history.slice(-719), s] } : prev);
      }
    });
    return () => { clearInterval(t); off(); };
  }, [load]);

  if (!ov && error) return <div className="flex-1 p-4 md:p-6 text-[14px] text-red-300">{error}</div>;
  if (!ov) {
    return (
      <div className="flex-1 h-full flex flex-col bg-zinc-900 overflow-hidden" data-testid="dashboard-loading">
        <PageHeader title="대시보드" sub={<Skeleton className="h-3.5 w-64 mt-1" />} />
        <SkeletonRegion label="대시보드를 불러오는 중" className="flex-1 overflow-hidden px-4 md:px-6 py-5 space-y-6">
          <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
            {Array.from({ length: 5 }, (_, i) => <SkeletonCard key={i} />)}
          </div>
          <Skeleton className="h-4 w-24" />
          <SkeletonTable rows={4} cols={7} />
          <Skeleton className="h-4 w-32" />
          <SkeletonTable rows={3} cols={5} />
        </SkeletonRegion>
      </div>
    );
  }

  const s = ov.latest;
  const hist = ov.history;
  const worstDisk = [...ov.disks].sort((a, b) => b.used / b.total - a.used / a.total)[0];
  const diskPct = worstDisk ? (100 * worstDisk.used) / worstDisk.total : null;

  return (
    <div className="flex-1 h-full flex flex-col bg-zinc-900 overflow-hidden" data-testid="dashboard">
      <PageHeader title="대시보드" sub={`${ov.host.hostname} · ${ov.host.platform} ${ov.host.arch} · 가동 ${formatUptime(ov.uptimeSec)}`} />
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-5 space-y-6">
        <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
          <StatCard testId="card-cpu" title={`CPU · ${ov.host.cpuCount}코어`} value={s ? `${s.cpu}%` : '—'} tone={levelClass(s?.cpu ?? null)}
            sub={s?.load1 !== null && s?.load1 !== undefined ? `load ${s.load1}` : ov.host.cpuModel}>
            <Sparkline label="CPU 최근 1시간" values={hist.map((h) => h.cpu)} width={200} />
          </StatCard>
          <StatCard testId="card-mem" title="메모리" value={s ? `${s.mem}%` : '—'} tone={levelClass(s?.mem ?? null, 75, 90)}
            sub={s ? `${formatBytes(s.memUsed)} / ${formatBytes(s.memTotal)}${s.swap !== null ? ` · 스왑 ${s.swap}%` : ''}` : ''}>
            <Sparkline label="메모리 최근 1시간" values={hist.map((h) => h.mem)} width={200} stroke="stroke-sky-400" />
          </StatCard>
          <StatCard testId="card-temp" title="CPU 온도" value={s?.temp !== null && s?.temp !== undefined ? `${s.temp}℃` : '—'} tone={levelClass(s?.temp ?? null, 70, 85)}
            sub={s?.temp === null ? '이 PC에서는 읽을 수 없음' : '센서 최고값'}>
            <Sparkline label="온도 최근 1시간" values={hist.map((h) => h.temp)} width={200} stroke="stroke-orange-400" />
          </StatCard>
          <StatCard testId="card-disk" title="디스크 (가장 찬 곳)" value={diskPct !== null ? `${Math.round(diskPct)}%` : '—'} tone={levelClass(diskPct, 80, 90)}
            sub={worstDisk ? `${worstDisk.mount} · 남은 공간 ${formatBytes(worstDisk.free)}` : ''}>
            {diskPct !== null && <Meter pct={diskPct} warn={80} label="디스크 사용률" />}
          </StatCard>
          <StatCard testId="card-app" title="AI Office 자체" value={s ? `${s.app.cpu}%` : '—'} sub={s ? `메모리 ${formatBytes(s.app.rss)} · 앱이 부하 원인인지 확인용` : ''} />
        </div>

        <AlertList alerts={ov.alerts} />

        <section className="space-y-3">
          <h2 className="text-[17px] font-semibold text-zinc-200">프로젝트</h2>
          {ov.projects.length === 0 ? <Empty>등록된 프로젝트가 없습니다</Empty> : (
            <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] lg:min-w-0 text-[14px]" data-testid="project-ops-table">
              <thead>
                <tr className="text-left text-[13px] text-zinc-400 border-b border-zinc-800">
                  <th className="font-medium py-2 pr-3">프로젝트</th>
                  <th className="font-medium py-2 px-3">터미널</th>
                  <th className="font-medium py-2 px-3">오류</th>
                  <th className="font-medium py-2 px-3">개발 서버</th>
                  <th className="font-medium py-2 px-3">헬스체크</th>
                  <th className="font-medium py-2 px-3">Git</th>
                  <th className="font-medium py-2 px-3">CPU</th>
                  <th className="font-medium py-2 px-3">메모리</th>
                  <th className="font-medium py-2 px-3">프로세스</th>
                </tr>
              </thead>
              <tbody>
                {ov.projects.map((p) => (
                  <tr key={p.id} className="border-b border-zinc-800/60 text-zinc-300 hover:bg-zinc-800/40">
                    <td className="py-2.5 pr-3">
                      <button className="text-zinc-100 hover:underline" onClick={() => setProject(p.id)}>{p.name}</button>
                      <div className="text-[12px] text-zinc-500 truncate max-w-[360px]">{p.rootPath}</div>
                    </td>
                    <td className="py-2.5 px-3">{p.terminals}</td>
                    <td className="py-2.5 px-3">
                      {p.issues.open === 0 ? <span className="text-zinc-500">—</span> : (
                        <button className="hover:underline" onClick={() => useAppStore.getState().openIssues({ projectId: p.id })} data-testid="dash-issues">
                          <span className="text-red-300">열림 {p.issues.open}</span>
                          {p.issues.new24h > 0 && <span className="ml-1.5 text-emerald-300">새 {p.issues.new24h}</span>}
                          {p.issues.regressed > 0 && <span className="ml-1.5 text-amber-300">재발 {p.issues.regressed}</span>}
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {p.devservers.total === 0 ? <span className="text-zinc-500">—</span> : (
                        <button className="hover:underline" onClick={() => setCurrentView('devservers')}>
                          <span className={p.devservers.running > 0 ? 'text-emerald-300' : 'text-zinc-400'}>{p.devservers.running}/{p.devservers.total} 실행</span>
                          {p.devservers.crashed > 0 && <span className="ml-1 text-red-300">· 비정상 {p.devservers.crashed}</span>}
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {p.probes.total === 0 ? <span className="text-zinc-500">—</span> : (
                        <button className="hover:underline" onClick={() => setCurrentView('probes')} data-testid="dash-probes">
                          {p.probes.down > 0 ? <span className="text-red-300">다운 {p.probes.down}</span> : <span className="text-emerald-300">정상 {p.probes.up}/{p.probes.total}</span>}
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {!p.git ? <span className="text-zinc-500">—</span> : (
                        <button className="hover:underline text-left" onClick={() => setCurrentView('git')} data-testid="dash-git">
                          <span className="font-mono text-[13px]">{p.git.branch ?? '?'}</span>
                          {p.git.dirty > 0 && <span className="ml-1.5 text-amber-300">변경 {p.git.dirty}곳</span>}
                          {p.git.ahead > 0 && <span className="ml-1.5 text-sky-300">↑{p.git.ahead}</span>}
                          {p.git.behind > 0 && <span className="ml-1.5 text-amber-300">↓{p.git.behind}</span>}
                          {p.git.repos > 1 && <span className="ml-1.5 text-zinc-400">저장소 {p.git.repos}</span>}
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{p.usage ? `${p.usage.cpu}%` : <span className="text-zinc-500">측정 중</span>}</td>
                    <td className="py-2.5 px-3 tabular-nums">{p.usage ? formatBytes(p.usage.rss) : '—'}</td>
                    <td className="py-2.5 px-3 tabular-nums">{p.usage ? p.usage.processes : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-[17px] font-semibold text-zinc-200 flex-1">부하 상위 프로세스</h2>
            <button className="text-[14px] text-zinc-400 hover:text-zinc-200" onClick={() => setCurrentView('system')}>전체 프로세스 보기 →</button>
          </div>
          {!ov.top ? <Empty>프로세스 정보를 모으는 중입니다…</Empty> : (
            <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] lg:min-w-0 text-[14px]" data-testid="top-processes">
              <thead>
                <tr className="text-left text-[13px] text-zinc-400 border-b border-zinc-800">
                  <th className="font-medium py-2 pr-3">프로세스</th><th className="font-medium py-2 px-3">PID</th><th className="font-medium py-2 px-3">CPU</th><th className="font-medium py-2 px-3">메모리</th><th className="font-medium py-2 px-3">소속</th>
                </tr>
              </thead>
              <tbody>
                {ov.top.map((p) => (
                  <tr key={p.pid} className="border-b border-zinc-800/60 text-zinc-300">
                    <td className="py-2.5 pr-3 max-w-[200px] md:max-w-[360px] truncate" title={p.cmd}>{p.name}</td>
                    <td className="py-2.5 px-3 tabular-nums text-zinc-400">{p.pid}</td>
                    <td className={`py-2.5 px-3 tabular-nums ${levelClass(p.cpu, 50, 80)}`}>{p.cpu}%</td>
                    <td className="py-2.5 px-3 tabular-nums">{formatBytes(p.rss)}</td>
                    <td className="py-2.5 px-3 text-zinc-400">{ownerText(p.owner)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export function AlertList({ alerts }: { alerts: OpsAlert[] }) {
  if (alerts.length === 0) {
    return <div className="text-[14px] text-emerald-400" data-testid="alerts-none">현재 경고 없음</div>;
  }
  return (
    <ul className="space-y-1.5" data-testid="alerts">
      {alerts.map((a) => (
        <li key={a.key} className={`px-3 py-2 rounded-lg border text-[14px] ${a.level === 'danger' ? 'bg-red-950/50 border-red-900 text-red-100' : 'bg-amber-950/40 border-amber-900/60 text-amber-100'}`}>
          {a.message}
          <span className="ml-2 text-[13px] opacity-70">{new Date(a.since).toLocaleTimeString()}부터</span>
        </li>
      ))}
    </ul>
  );
}

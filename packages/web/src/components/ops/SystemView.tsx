import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { onWsMessage } from '../../lib/ws';
import { apiError } from '../../lib/harness';
import { relativeTime, sqliteTime } from '../../lib/format';
import {
  formatBytes, levelClass, ownerText, useOpsWatch,
  type AlertRules, type DiskInfo, type Overview, type ProcRow, type Sample,
} from '../../lib/ops';
import { SkeletonCard, SkeletonList, SkeletonRegion, SkeletonTable } from '../Skeleton';
import { Empty, Meter, PageHeader, Sparkline } from './common';
import { AlertList } from './DashboardView';

type Tab = 'overview' | 'disk' | 'rules';

export function SystemView() {
  useOpsWatch();
  const [tab, setTab] = useState<Tab>('overview');
  return (
    <div className="flex-1 h-full flex flex-col bg-zinc-900 overflow-hidden" data-testid="system-view">
      <PageHeader title="시스템" sub="이 앱이 돌고 있는 PC의 CPU·메모리·온도·프로세스와 디스크" />
      <div className="flex gap-1 px-4 md:px-6 border-b border-zinc-800 shrink-0 overflow-x-auto no-scrollbar" role="tablist">
        {([['overview', '개요 · 프로세스'], ['disk', '디스크'], ['rules', '경고 기준']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="sub-tab">
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-5">
        {tab === 'overview' && <OverviewTab />}
        {tab === 'disk' && <DiskTab />}
        {tab === 'rules' && <RulesTab />}
      </div>
    </div>
  );
}

// ── 개요 · 프로세스 ──

type MinutePoint = { ts: string; cpu: number; mem: number; swap: number | null; load1: number | null; temp: number | null };

function OverviewTab() {
  const [ov, setOv] = useState<Overview | null>(null);
  const [range, setRange] = useState<'1h' | '24h' | '168h'>('1h');
  const [minutes, setMinutes] = useState<MinutePoint[]>([]);
  const [procs, setProcs] = useState<{ at: number | null; warm: boolean; rows: ProcRow[] } | null>(null);
  const [sort, setSort] = useState<'cpu' | 'rss'>('cpu');
  const [q, setQ] = useState('');

  const loadProcs = useCallback(() => {
    api<{ at: number | null; warm: boolean; rows: ProcRow[] }>('/api/ops/processes').then(setProcs).catch(() => {});
  }, []);

  useEffect(() => {
    api<Overview>('/api/ops/overview').then(setOv).catch(() => {});
    loadProcs();
    return onWsMessage((m) => {
      if (m.type === 'ops.processes') loadProcs();
      if (m.type === 'ops.alert') api<Overview>('/api/ops/overview').then(setOv).catch(() => {});
      if (m.type === 'ops.metrics') {
        const s = m['sample'] as Sample;
        setOv((p) => p ? { ...p, latest: s, history: [...p.history.slice(-719), s] } : p);
      }
    });
  }, [loadProcs]);

  useEffect(() => {
    if (range === '1h') return;
    api<{ points: MinutePoint[] }>(`/api/ops/history?hours=${range === '24h' ? 24 : 168}`).then((r) => setMinutes(r.points)).catch(() => setMinutes([]));
  }, [range]);

  const rows = useMemo(() => {
    const list = procs?.rows ?? [];
    const needle = q.trim().toLowerCase();
    const filtered = needle ? list.filter((r) => `${r.name} ${r.cmd} ${r.pid} ${ownerText(r.owner)}`.toLowerCase().includes(needle)) : list;
    return [...filtered].sort((a, b) => (sort === 'cpu' ? b.cpu - a.cpu || b.rss - a.rss : b.rss - a.rss)).slice(0, 200);
  }, [procs, q, sort]);

  if (!ov) {
    return (
      <SkeletonRegion label="시스템 정보를 불러오는 중" className="space-y-6">
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">{Array.from({ length: 4 }, (_, i) => <SkeletonCard key={i} />)}</div>
        <SkeletonTable rows={5} cols={5} />
      </SkeletonRegion>
    );
  }
  const s = ov.latest;
  const series = range === '1h'
    ? { cpu: ov.history.map((h) => h.cpu), mem: ov.history.map((h) => h.mem), temp: ov.history.map((h) => h.temp) }
    : { cpu: minutes.map((h) => h.cpu), mem: minutes.map((h) => h.mem), temp: minutes.map((h) => h.temp) };

  return (
    <div className="space-y-6">
      <div className="text-[14px] text-zinc-400 flex flex-wrap gap-x-4 gap-y-1">
        <span>{ov.host.cpuModel || 'CPU'} · {ov.host.cpuCount}코어</span>
        <span>메모리 {formatBytes(ov.host.totalMem)}</span>
        <span>{ov.host.platform} {ov.host.release}</span>
      </div>

      <AlertList alerts={ov.alerts} />

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[17px] font-semibold text-zinc-200 flex-1">추이</h2>
          <div className="segmented">
            {(['1h', '24h', '168h'] as const).map((r) => (
              <button key={r} onClick={() => setRange(r)} aria-pressed={range === r}>
                {r === '1h' ? '1시간' : r === '24h' ? '24시간' : '7일'}
              </button>
            ))}
          </div>
        </div>
        {range !== '1h' && minutes.length < 2 && <p className="text-[13px] text-zinc-400">1분 단위 기록이 쌓이면 표시됩니다.</p>}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Trend label="CPU" now={s ? `${s.cpu}%` : '—'} tone={levelClass(s?.cpu ?? null)} values={series.cpu} stroke="stroke-violet-400" />
          <Trend label="메모리" now={s ? `${s.mem}%` : '—'} tone={levelClass(s?.mem ?? null, 75, 90)} values={series.mem} stroke="stroke-sky-400" />
          <Trend label="온도" now={s?.temp !== null && s?.temp !== undefined ? `${s.temp}℃` : '—'} tone={levelClass(s?.temp ?? null, 70, 85)} values={series.temp} stroke="stroke-orange-400" max={100} />
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[17px] font-semibold text-zinc-200">프로세스</h2>
          <span className="text-[13px] text-zinc-400 flex-1 min-w-0">
            {procs?.at ? `${new Date(procs.at).toLocaleTimeString()} 기준 · ${procs.rows.length}개` : '모으는 중…'}
            {procs && !procs.warm && ' · CPU는 두 번째 측정부터 표시'}
          </span>
          <div className="flex items-center gap-2 w-full md:w-auto">
          <input aria-label="프로세스 검색" placeholder="이름, PID, 프로젝트" value={q} onChange={(e) => setQ(e.target.value)}
            className="field flex-1 min-w-0 md:flex-initial md:w-56" />
          <select aria-label="정렬" value={sort} onChange={(e) => setSort(e.target.value as 'cpu' | 'rss')} className="field">
            <option value="cpu">CPU 순</option>
            <option value="rss">메모리 순</option>
          </select>
          </div>
        </div>
        {rows.length === 0 ? <Empty>{procs ? '맞는 프로세스가 없습니다' : '프로세스 정보를 모으는 중입니다…'}</Empty> : (
          <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] lg:min-w-0 text-[14px]" data-testid="process-table">
            <thead>
              <tr className="text-left text-[13px] text-zinc-400 border-b border-zinc-800">
                <th className="font-medium py-2 pr-3">이름</th><th className="font-medium py-2 px-3">PID</th><th className="font-medium py-2 px-3">CPU</th><th className="font-medium py-2 px-3">메모리</th><th className="font-medium py-2 px-3">소속</th><th className="font-medium py-2 px-3">명령줄</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.pid} className="border-b border-zinc-800/60 text-zinc-300" data-testid="process-row">
                  <td className="py-2.5 pr-3 max-w-[180px] truncate">{p.name}</td>
                  <td className="py-2.5 px-3 tabular-nums text-zinc-400">{p.pid}</td>
                  <td className={`py-2.5 px-3 tabular-nums ${levelClass(p.cpu, 50, 80)}`}>{p.cpu}%</td>
                  <td className="py-2.5 px-3 tabular-nums">{formatBytes(p.rss)}</td>
                  <td className="py-2.5 px-3 text-zinc-400 max-w-[200px] truncate">{ownerText(p.owner)}</td>
                  <td className="py-2.5 px-3 text-zinc-400 font-mono text-[13px] max-w-[420px] truncate" title={p.cmd}>{p.cmd}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Trend({ label, now, tone, values, stroke, max = 100 }: { label: string; now: string; tone: string; values: (number | null)[]; stroke: string; max?: number }) {
  return (
    <div className="rounded-lg border border-zinc-800 p-4 space-y-2">
      <div className="flex items-baseline gap-2">
        <span className="text-[14px] text-zinc-400 flex-1">{label}</span>
        <span className={`text-[22px] font-semibold tabular-nums ${tone}`}>{now}</span>
      </div>
      <Sparkline label={`${label} 추이`} values={values} width={320} height={60} stroke={stroke} max={max} />
    </div>
  );
}

// ── 디스크 ──

interface ScanRow {
  target: string; label: string; kind: 'project' | 'claude' | 'app'; projectId: string | null;
  bytes: number; files: number; truncated: boolean; error: string | null; durationMs: number; scannedAt: string;
  breakdown: { path: string; name: string; bytes: number; files: number; hint: string | null }[];
}
interface ScanState { running: boolean; progress: { done: number; total: number; current: string } | null }

function DiskTab() {
  const [disks, setDisks] = useState<DiskInfo[] | null>(null);
  const [scan, setScan] = useState<{ state: ScanState; results: ScanRow[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const loadScan = useCallback(() => {
    api<{ state: ScanState; results: ScanRow[] }>('/api/ops/disk-usage').then(setScan).catch(() => {});
  }, []);

  useEffect(() => {
    api<{ disks: DiskInfo[] }>('/api/ops/disks').then((r) => setDisks(r.disks)).catch(() => setDisks([]));
    loadScan();
    return onWsMessage((m) => {
      if (m.type === 'ops.disk-scan') {
        const st = m['state'] as ScanState;
        setScan((p) => (p ? { ...p, state: st } : p));
        if (!st.running) loadScan();
      }
    });
  }, [loadScan]);

  async function start() {
    setError(null);
    try {
      const r = await api<{ state: ScanState }>('/api/ops/disk-usage/scan', { method: 'POST' });
      setScan((p) => ({ state: r.state, results: p?.results ?? [] }));
    } catch (e) { setError(apiError(e).message); }
  }

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(text); setTimeout(() => setCopied(null), 1500); } catch { /* clipboard blocked */ }
  }

  const running = scan?.state.running ?? false;
  const prog = scan?.state.progress;

  return (
    <div className="space-y-6" data-testid="disk-tab">
      <section className="space-y-3">
        <h2 className="text-[17px] font-semibold text-zinc-200">드라이브</h2>
        {!disks ? <SkeletonRegion label="드라이브 정보를 불러오는 중"><SkeletonList rows={2} /></SkeletonRegion> : disks.length === 0 ? <Empty>드라이브 정보를 읽지 못했습니다</Empty> : (
          <div className="space-y-3" data-testid="disk-list">
            {disks.map((d) => {
              const pct = (100 * d.used) / d.total;
              return (
                <div key={d.mount} className="space-y-1.5">
                  <div className="flex flex-wrap text-[14px] gap-x-3 gap-y-0.5">
                    <span className="font-mono text-zinc-200 break-all">{d.mount}</span>
                    <span className="text-zinc-400 flex-1 min-w-0 break-all">{d.device} {d.fsType}</span>
                    <span className={`tabular-nums ${levelClass(pct, 80, 90)}`}>{Math.round(pct)}%</span>
                    <span className="text-zinc-400 tabular-nums">{formatBytes(d.used)} / {formatBytes(d.total)} · 남음 {formatBytes(d.free)}</span>
                  </div>
                  <Meter pct={pct} warn={80} label={`${d.mount} 사용률`} />
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap md:flex-nowrap items-center gap-x-3 gap-y-2">
          <h2 className="text-[17px] font-semibold text-zinc-200 flex-1">폴더 크기</h2>
          {running && prog && <span className="text-[13px] text-zinc-400 min-w-0 break-all" data-testid="scan-progress">계산 중 {prog.done}/{prog.total} · {prog.current}</span>}
          <button onClick={() => void start()} disabled={running} className="btn bg-zinc-700 enabled:hover:bg-zinc-600 text-zinc-100">
            {running ? '계산 중…' : '폴더 크기 계산'}
          </button>
        </div>
        <p className="text-[13px] text-zinc-400">프로젝트 폴더, Claude 대화 기록, 앱 데이터의 크기를 계산합니다. 앱은 아무것도 지우지 않습니다. 정리는 안내된 명령으로 직접 하세요.</p>
        {error && <p role="alert" className="text-[14px] text-red-300">{error}</p>}
        {!scan || scan.results.length === 0 ? <Empty>아직 계산한 적이 없습니다</Empty> : (
          <ul className="divide-y divide-zinc-800 border-y border-zinc-800" data-testid="scan-results">
            {scan.results.map((r) => (
              <li key={r.target} className="py-2.5">
                <button className="w-full flex flex-wrap md:flex-nowrap items-center gap-x-3 gap-y-0.5 text-left text-[14px] min-h-9" onClick={() => setOpen(open === r.target ? null : r.target)} aria-expanded={open === r.target}>
                  <span className="text-zinc-400 w-3">{open === r.target ? '▾' : '▸'}</span>
                  <span className="text-zinc-100 flex-1 min-w-0 md:flex-initial md:w-56 truncate">{r.label}</span>
                  <span className="font-mono text-[13px] text-zinc-400 order-last md:order-none basis-full md:basis-0 pl-6 md:pl-0 flex-1 min-w-0 truncate">{r.target}</span>
                  <span className="tabular-nums text-zinc-200 md:w-20 text-right">{formatBytes(r.bytes)}</span>
                  <span className="tabular-nums text-zinc-400 md:w-24 text-right">{r.files.toLocaleString()}개</span>
                  <span className="text-zinc-500 md:w-20 text-right" title={r.scannedAt}>{relativeTime(sqliteTime(r.scannedAt))}</span>
                </button>
                {r.truncated && <p className="ml-6 text-[13px] text-amber-300">항목이 너무 많아 일부만 계산했습니다</p>}
                {r.error && <p className="ml-6 text-[13px] text-red-300">{r.error}</p>}
                {open === r.target && (
                  <div className="ml-6 mt-2 space-y-1" data-testid="breakdown">
                    {r.breakdown.length === 0 ? <p className="text-[13px] text-zinc-400">큰 빌드·의존성 폴더가 없습니다</p> : r.breakdown.map((b) => (
                      <div key={b.path} className="flex flex-wrap md:flex-nowrap items-center gap-x-3 gap-y-0.5 text-[13px]">
                        <span className="font-mono text-zinc-300 flex-1 min-w-0 md:flex-initial md:w-72 truncate" title={b.path}>{b.name}</span>
                        <span className="tabular-nums text-zinc-200 md:w-20 text-right">{formatBytes(b.bytes)}</span>
                        <span className="text-zinc-400 order-last md:order-none basis-full md:basis-0 flex-1 min-w-0 truncate">{b.hint}</span>
                        <button onClick={() => void copy(b.path)} className="text-zinc-400 hover:text-zinc-100 min-h-9 md:min-h-0">{copied === b.path ? '복사됨' : '경로 복사'}</button>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ── 경고 기준 ──

const RULE_FIELDS: { key: keyof AlertRules; label: string; unit: string }[] = [
  { key: 'cpuPct', label: 'CPU 사용률', unit: '% 이상' },
  { key: 'cpuMin', label: 'CPU 지속 시간', unit: '분' },
  { key: 'memPct', label: '메모리 사용률', unit: '% 이상' },
  { key: 'memMin', label: '메모리 지속 시간', unit: '분' },
  { key: 'swapPct', label: '스왑 사용률', unit: '% 이상 (2분)' },
  { key: 'tempC', label: 'CPU 온도', unit: '℃ 이상 (1분)' },
  { key: 'diskFreePct', label: '디스크 여유', unit: '% 미만' },
];

function RulesTab() {
  const [rules, setRules] = useState<AlertRules | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<AlertRules>('/api/ops/alert-rules').then((r) => { setRules(r); setDraft(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)]))); }).catch(() => {});
  }, []);

  async function save() {
    setError(null);
    const body = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)]));
    try {
      const r = await api<AlertRules>('/api/ops/alert-rules', { method: 'PUT', body: JSON.stringify(body) });
      setRules(r);
      setMsg('저장했습니다');
      setTimeout(() => setMsg(null), 2000);
    } catch (e) { setError(apiError(e).message === 'Invalid body' ? '값의 범위를 확인하세요 (백분율은 0~100)' : apiError(e).message); }
  }

  if (!rules) return <div className="text-[14px] text-zinc-400">불러오는 중…</div>;
  return (
    <div className="max-w-[520px] space-y-4" data-testid="rules-tab">
      <p className="text-[14px] text-zinc-400">값을 넘은 상태가 지속 시간 동안 이어지면 경고가 켜지고, 상태가 바뀔 때만 알림을 보냅니다.</p>
      {RULE_FIELDS.map((f) => (
        <label key={f.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-zinc-300">
          <span className="w-32 md:w-40 shrink-0">{f.label}</span>
          <input aria-label={f.label} type="number" value={draft[f.key] ?? ''} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
            className="field w-24 tabular-nums" />
          <span className="text-zinc-400">{f.unit}</span>
        </label>
      ))}
      <div className="flex items-center gap-3 pt-2">
        <button onClick={() => void save()} className="btn btn-accent">저장</button>
        {msg && <span className="text-[14px] text-emerald-400" role="status">{msg}</span>}
        {error && <span className="text-[14px] text-red-300" role="alert">{error}</span>}
      </div>
    </div>
  );
}

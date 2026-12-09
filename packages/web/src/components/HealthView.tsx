import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../api/client';
import { harnessApi, apiError } from '../lib/harness';
import { useAppStore } from '../stores/app';
import { DiffDialog, type DiffFile } from './DiffDialog';
import { Btn } from './harness/common';
import { insertRule, headings } from './harness/MemoryEditor';

type FindingType = 'bloat' | 'unused-skill' | 'quiet-hook' | 'promote' | 'conflict';
interface Finding {
  fingerprint: string; type: FindingType; projectId: string | null; projectName: string; targetKey: string; message: string; note: string | null; proposable: boolean;
  promote?: { line: string; projects: Array<{ id: string; name: string; key: string }>; configDir: string };
}

const TYPE_LABEL: Record<FindingType, string> = { bloat: '비대화', 'unused-skill': '미사용', 'quiet-hook': '미발동 훅', promote: '전역 승격', conflict: '충돌' };
const TYPE_CLASS: Record<FindingType, string> = { bloat: 'text-amber-300', 'unused-skill': 'text-zinc-300', 'quiet-hook': 'text-zinc-300', promote: 'text-blue-300', conflict: 'text-red-300' };

function normalize(line: string): string | null {
  const m = /^\s*[-*]\s+(.+?)\s*$/.exec(line);
  return m ? m[1]!.replace(/\s+/g, ' ').trim().toLowerCase() : null;
}

interface PromoteWrite { target: { projectId: string }; key: string; text: string; hash: string }

export function HealthView() {
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(false);
  const [conflictProject, setConflictProject] = useState('');
  const [conflictBusy, setConflictBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promote, setPromote] = useState<{ finding: Finding; files: DiffFile[]; writes: PromoteWrite[] } | null>(null);
  const [promoteBusy, setPromoteBusy] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);
  const setCurrentView = useAppStore((s) => s.setCurrentView);

  const load = useCallback(() => {
    setLoading(true);
    api<Finding[]>('/api/health/report').then((f) => { setFindings(f); setError(null); }).catch((e) => setError(apiError(e).message)).finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    load();
    api<Project[]>('/api/projects').then((p) => { setProjects(p); setConflictProject(p[0]?.id ?? ''); }).catch(() => {});
  }, [load]);

  const counts = useMemo(() => {
    const f = findings ?? [];
    return {
      bloat: f.filter((x) => x.type === 'bloat').length,
      conflict: f.filter((x) => x.type === 'conflict').length,
      unused: f.filter((x) => x.type === 'unused-skill').length,
      quiet: f.filter((x) => x.type === 'quiet-hook').length,
      promote: f.filter((x) => x.type === 'promote').length,
    };
  }, [findings]);

  async function ignore(f: Finding) {
    await api('/api/health/ignore', { method: 'POST', body: JSON.stringify({ fingerprint: f.fingerprint }) });
    setFindings((list) => (list ?? []).filter((x) => x.fingerprint !== f.fingerprint));
  }

  async function propose(f: Finding) {
    try {
      await api('/api/health/propose', { method: 'POST', body: JSON.stringify({ fingerprint: f.fingerprint }) });
      setCurrentView('proposals');
    } catch (e) { setError(apiError(e).message); }
  }

  async function findConflicts() {
    if (!conflictProject) return;
    setConflictBusy(true);
    setError(null);
    try {
      await api('/api/health/conflicts', { method: 'POST', body: JSON.stringify({ projectId: conflictProject }) });
      load();
    } catch (e) { setError(apiError(e).message); } finally { setConflictBusy(false); }
  }

  async function startPromote(f: Finding) {
    if (!f.promote) return;
    setPromoteError(null);
    try {
      const first = f.promote.projects[0]!;
      const g = await harnessApi.file({ projectId: first.id }, 'global:CLAUDE.md');
      const hs = headings(g.text);
      const rulesHeading = hs.find((h) => /^(규칙|rules?)$/i.test(h.title));
      const gAfter = g.text.trim() ? insertRule(g.text, rulesHeading?.line ?? null, f.promote.line) : `## 규칙\n- ${f.promote.line}\n`;
      const files: DiffFile[] = [{ file: g.abs, scope: 'global', before: g.text, after: gAfter }];
      const writes: PromoteWrite[] = [{ target: { projectId: first.id }, key: 'global:CLAUDE.md', text: gAfter, hash: g.hash }];
      const key = f.promote.line.replace(/\s+/g, ' ').trim().toLowerCase();
      for (const p of f.promote.projects) {
        const v = await harnessApi.file({ projectId: p.id }, p.key);
        const after = v.text.split('\n').filter((ln) => normalize(ln) !== key).join('\n');
        files.push({ file: `${p.name} · ${v.abs}`, scope: v.scope === 'team' ? 'team' : 'personal', before: v.text, after });
        writes.push({ target: { projectId: p.id }, key: p.key, text: after, hash: v.hash });
      }
      setPromote({ finding: f, files, writes });
    } catch (e) { setError(apiError(e).message); }
  }

  async function applyPromote() {
    if (!promote) return;
    setPromoteBusy(true);
    setPromoteError(null);
    try {
      for (const w of promote.writes) {
        await harnessApi.write(w.target, w.key, w.text, w.hash, `전역 승격: ${promote.finding.promote?.line ?? ''}`);
      }
      setPromote(null);
      load();
    } catch (e) {
      setPromoteError(`${apiError(e).message} (앞선 파일은 이미 바뀌었을 수 있습니다. 변경 이력에서 확인하세요)`);
    } finally { setPromoteBusy(false); }
  }

  return (
    <div className="flex-1 flex flex-col h-full bg-zinc-900 overflow-hidden">
      <header className="shrink-0 flex items-center gap-x-4 gap-y-2 px-4 md:px-6 py-5 border-b border-zinc-800 flex-wrap">
        <div className="flex-1 min-w-0">
          <h1 className="text-[22px] leading-6 font-semibold text-zinc-100">하네스 점검</h1>
          <span className="block text-[14px] text-zinc-400 mt-1">프로젝트 {projects.length}개 + 전역 · 점검은 파일을 바꾸지 않습니다</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <select aria-label="모순 찾을 프로젝트" value={conflictProject} onChange={(e) => setConflictProject(e.target.value)} className="field max-w-full min-w-0">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <Btn onClick={() => void findConflicts()} disabled={conflictBusy || !conflictProject}>{conflictBusy ? 'Claude가 찾는 중…' : 'Claude로 충돌 규칙 찾기'}</Btn>
          <Btn onClick={load} disabled={loading}>{loading ? '점검 중…' : '지금 점검'}</Btn>
        </div>
      </header>
      <main className="flex-1 overflow-y-auto px-4 md:px-6 py-5 space-y-6">
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] gap-3" data-testid="health-summary">
          <Card label="비대해진 문서" n={counts.bloat} warn />
          <Card label="서로 충돌하는 규칙" n={counts.conflict} danger />
          <Card label="안 쓰는 스킬" n={counts.unused} />
          <Card label="발동 안 한 훅" n={counts.quiet} />
          <Card label="전역 승격 후보" n={counts.promote} />
        </div>
        <section aria-labelledby="hl" className="bg-zinc-950/40 border border-zinc-800 rounded-lg overflow-hidden">
          <h2 id="hl" className="px-4 py-3 text-[15px] font-semibold text-zinc-100 border-b border-zinc-800">발견한 항목</h2>
          {findings?.length === 0 && <p className="px-4 py-3 text-[14px] text-zinc-400">정리할 것이 없습니다.</p>}
          <ul>
            {findings?.map((f) => (
              <li key={f.fingerprint} className="flex flex-wrap lg:flex-nowrap items-start gap-x-3 gap-y-2 px-4 py-3 border-t border-zinc-800 first:border-t-0" data-testid="health-item">
                <span className={`w-20 shrink-0 text-[14px] ${TYPE_CLASS[f.type]}`}>{TYPE_LABEL[f.type]}</span>
                <span className="w-24 shrink-0 text-[14px] text-zinc-400">{f.projectName}</span>
                <span className="flex-1 min-w-[220px] lg:min-w-0 text-[14px] text-zinc-200">
                  {f.message}
                  {f.note && <span className="block text-[13px] text-zinc-400 mt-0.5">{f.note}</span>}
                </span>
                <span className="flex flex-wrap gap-2 shrink-0">
                  {f.type === 'promote' && <Btn kind="primary" onClick={() => void startPromote(f)}>전역으로 올리기</Btn>}
                  {f.proposable && <Btn onClick={() => void propose(f)}>제안 만들기</Btn>}
                  <Btn kind="ghost" onClick={() => void ignore(f)}>{f.type === 'quiet-hook' ? '확인함' : '무시'}</Btn>
                </span>
              </li>
            ))}
          </ul>
        </section>
        <p className="text-[13px] text-zinc-400">"제안 만들기"를 누르면 제안함으로 갑니다. 거기서 Claude와 다듬은 뒤 승인해야 적용됩니다. 무시한 항목은 다시 보이지 않습니다.</p>
      </main>
      {promote && (
        <DiffDialog
          title={`전역 승격: ${promote.finding.promote?.line ?? ''}`}
          files={promote.files}
          reason="여러 프로젝트에 똑같이 있는 규칙을 전역 CLAUDE.md 한 곳으로 모읍니다"
          applyNote="CLAUDE.md는 새로 여는 터미널부터 적용됩니다. 같은 계정의 모든 프로젝트에 적용됩니다."
          applyLabel="올리기"
          busy={promoteBusy}
          error={promoteError}
          onCancel={() => setPromote(null)}
          onApply={() => void applyPromote()}
        />
      )}
    </div>
  );
}

function Card({ label, n, warn, danger }: { label: string; n: number; warn?: boolean; danger?: boolean }) {
  return (
    <div className="bg-zinc-950/60 border border-zinc-800 rounded-lg p-4 space-y-2">
      <div className="text-[13px] text-zinc-400">{label}</div>
      <div className={`text-[28px] leading-7 font-semibold tabular-nums ${n && danger ? 'text-red-300' : n && warn ? 'text-amber-300' : 'text-zinc-100'}`}>{n}</div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../../api/client';
import { useAppStore, type HarnessSection } from '../../stores/app';
import { harnessApi, type ChangeRecord, type FileList } from '../../lib/harness';
import { relativeTime, sqliteTime } from '../../lib/format';
import { SectionHeader } from './common';
import { useUsage } from '../../lib/usage';

const SOURCE_LABEL: Record<string, string> = { manual: '수동', bootstrap: 'Bootstrap', proposal: '제안', revert: '되돌리기', move: '이동', 'hook-library': '훅 라이브러리', 'status-hook': '상태 훅' };

export function Overview({ project, files }: { project: Project; files: FileList }) {
  const openHarness = useAppStore((s) => s.openHarness);
  const [changes, setChanges] = useState<ChangeRecord[]>([]);
  const [mode, setMode] = useState(project.harnessMode);
  const [modeError, setModeError] = useState<string | null>(null);
  const usage = useUsage(project.id);

  useEffect(() => { setMode(project.harnessMode); }, [project.harnessMode]);
  useEffect(() => {
    harnessApi.changes({ projectId: project.id }).then((c) => setChanges(c.slice(0, 5))).catch(() => {});
  }, [project.id, files]);

  async function changeMode(m: 'personal' | 'team') {
    setMode(m);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: JSON.stringify({ harnessMode: m }) });
    } catch (e) {
      setModeError(String(e));
      setMode(project.harnessMode);
    }
  }

  const p = files.project;
  const memory = p.filter((f) => f.kind === 'memory' && f.exists);
  const memLines = memory.reduce((n, f) => n + f.lines, 0);
  const memTokens = memory.reduce((n, f) => n + f.tokens, 0);
  const skills = p.filter((f) => f.kind === 'skill');
  const gSkills = files.global.filter((f) => f.kind === 'skill');
  const commands = p.filter((f) => f.kind === 'command');
  const gCommands = files.global.filter((f) => f.kind === 'command');
  const settings = p.filter((f) => f.kind === 'settings' && f.exists);
  const issues = [...p, ...files.global].flatMap((f) => f.issues.map((i) => ({ ...i, file: f })));
  const sectionOf = (kind: string): HarnessSection => (kind === 'memory' ? 'memory' : kind === 'skill' || kind === 'command' ? 'skills' : 'settings');

  const card = (section: HarnessSection, title: string, big: string, sub: string, warn = false, testId?: string) => (
    <button data-testid={testId} onClick={() => openHarness(section)} className={`text-left bg-zinc-900 border rounded-xl p-4 hover:bg-zinc-800/70 ${warn ? 'border-amber-800' : 'border-zinc-800'}`}>
      <div className="text-[12px] text-zinc-400">{title}</div>
      <div className="text-[20px] font-bold text-zinc-100 mt-0.5">{big}</div>
      <div className={`text-[12px] mt-0.5 ${warn ? 'text-amber-300' : 'text-zinc-500'}`}>{sub}</div>
    </button>
  );

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      <SectionHeader title="하네스 개요" sub="이 프로젝트에서 Claude Code가 읽는 지시문, 스킬, 설정을 모아 보여줍니다.">
        <span className="text-[12px] text-zinc-400">기본 쓰기 위치</span>
        <div role="group" aria-label="쓰기 모드" className="flex border border-zinc-700 rounded-lg overflow-hidden">
          <button aria-pressed={mode === 'personal'} onClick={() => void changeMode('personal')} className={`px-3 py-1.5 text-[13px] ${mode === 'personal' ? 'bg-violet-950 text-violet-200' : 'text-zinc-400 hover:bg-zinc-800'}`}>개인</button>
          <button aria-pressed={mode === 'team'} onClick={() => void changeMode('team')} className={`px-3 py-1.5 text-[13px] ${mode === 'team' ? 'bg-blue-950 text-blue-200' : 'text-zinc-400 hover:bg-zinc-800'}`}>팀</button>
        </div>
        <button onClick={() => openHarness('bootstrap')} className="px-3 py-1.5 rounded-lg border border-zinc-700 text-[13px] text-zinc-200 hover:bg-zinc-800">Bootstrap</button>
      </SectionHeader>
      {modeError && <p role="alert" className="text-[12px] text-red-300">{modeError}</p>}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3">
        {card('memory', 'CLAUDE.md', memory.length ? `${memLines}줄` : '없음', memory.length ? `약 ${memTokens.toLocaleString()}토큰${p.filter((f) => f.kind === 'memory').some((f) => f.issues.length) ? ' · 경고 있음' : ''}` : '만들기', p.filter((f) => f.kind === 'memory').some((f) => f.issues.length), 'card-memory')}
        {card('skills', '스킬·명령', `${skills.length + commands.length}`, `스킬 ${skills.length} · 명령 ${commands.length} · 전역 ${gSkills.length + gCommands.length}`, false, 'card-skills')}
        {card('hooks', '훅', '라이브러리', '위험 명령 차단 · 자동 검사 · 테스트 게이트', false, 'card-hooks')}
        {card('settings', '설정 파일', `${settings.length}`, `${settings.map((s) => s.rel.replace('.claude/', '')).join(', ') || '없음'}${usage ? ` · 이번 주 거부 ${usage.denials7d}회` : ''}`, settings.some((s) => s.issues.length), 'card-settings')}
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,360px),1fr))] gap-4">
        <section aria-labelledby="ov-issues" className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-2">
          <h3 id="ov-issues" className="text-[15px] font-semibold text-zinc-100">확인할 것</h3>
          {issues.length === 0 && <p className="text-[13px] text-zinc-500">경고가 없습니다.</p>}
          {issues.slice(0, 8).map((i, idx) => (
            <button key={idx} onClick={() => openHarness(sectionOf(i.file.kind), i.file.key)} data-testid="overview-issue"
              className={`block w-full text-left px-3 py-2 rounded-lg text-[13px] ${i.level === 'error' ? 'bg-red-950/60 text-red-200' : 'bg-amber-950/40 text-amber-100'}`}>
              <span className="font-mono text-[12px] opacity-80">{i.file.rel}{i.line ? `:${i.line}` : ''}</span> · {i.message}
            </button>
          ))}
        </section>
        <section aria-labelledby="ov-recent" className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 id="ov-recent" className="text-[15px] font-semibold text-zinc-100">최근 변경</h3>
            <button onClick={() => openHarness('history')} className="text-[13px] text-blue-300 hover:text-blue-200">전체</button>
          </div>
          {changes.length === 0 && <p className="text-[13px] text-zinc-500">아직 앱에서 바꾼 내용이 없습니다.</p>}
          {changes.map((c) => (
            <div key={c.id} className="flex items-center gap-2.5 text-[13px]">
              <span className="text-zinc-500 w-16 shrink-0">{relativeTime(sqliteTime(c.at))}</span>
              <span className="flex-1 min-w-0 truncate text-zinc-200">{c.reason}</span>
              <span className="font-mono text-[11px] text-zinc-500 truncate max-w-[40%]">{c.key.replace(/^[a-z]+:/, '')}</span>
              <span className="text-[11px] text-zinc-400 shrink-0">{SOURCE_LABEL[c.source] ?? c.source}</span>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../../api/client';
import { useAppStore, type HarnessSection } from '../../stores/app';
import { harnessApi, apiError, type ChangeRecord, type FileList, type HarnessMap, type MapItem } from '../../lib/harness';
import { onWsMessage } from '../../lib/ws';
import { relativeTime, sqliteTime } from '../../lib/format';
import { SectionHeader, Btn } from './common';
import { AskDialog, type AskRequest } from './AskDialog';

const SOURCE_LABEL: Record<string, string> = { manual: '수동', bootstrap: 'Bootstrap', proposal: '제안', revert: '되돌리기', move: '이동', 'hook-library': '훅 라이브러리', 'status-hook': '상태 훅', import: '가져오기', store: '보관함' };

const ORIGIN: Record<MapItem['source'], { label: string; cls: string }> = {
  global: { label: '전역', cls: 'bg-teal-950 text-teal-200' },
  team: { label: '팀', cls: 'bg-blue-950 text-blue-200' },
  personal: { label: '개인', cls: 'bg-violet-950 text-violet-200' },
  plugin: { label: '플러그인', cls: 'bg-zinc-800 text-zinc-200' },
  app: { label: 'AI Office', cls: 'bg-zinc-800 text-zinc-200' },
};

const LOAD: Record<MapItem['load'], string> = { always: '항상', folder: '폴더 작업 시', call: '부를 때', none: '' };

/** Harness map: everything Claude Code reads in this project, in load order, with cost and usage. */
export function Overview({ project, files }: { project: Project; files: FileList }) {
  const openHarness = useAppStore((s) => s.openHarness);
  const [map, setMap] = useState<HarnessMap | null>(null);
  const [changes, setChanges] = useState<ChangeRecord[]>([]);
  const [mode, setMode] = useState(project.harnessMode);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<AskRequest | null>(null);

  const load = useCallback(() => {
    harnessApi.map({ projectId: project.id }).then((m) => { setMap(m); setError(null); }).catch((e) => setError(apiError(e).message));
  }, [project.id]);
  useEffect(() => { load(); }, [load, files]);
  useEffect(() => onWsMessage((m) => { if (m.type === 'harness.changed') load(); }), [load]);
  // files changed by Claude in a terminal: refresh when a turn ends there
  useEffect(() => onWsMessage((m) => { if (m.type === 'terminal.status' && (m as { status?: string }).status === 'done') load(); }), [load]);
  useEffect(() => { setMode(project.harnessMode); }, [project.harnessMode]);
  useEffect(() => {
    harnessApi.changes({ projectId: project.id }).then((c) => setChanges(c.slice(0, 5))).catch(() => {});
  }, [project.id, files]);

  async function changeMode(m: 'personal' | 'team') {
    setMode(m);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: JSON.stringify({ harnessMode: m }) });
    } catch (e) {
      setError(String(e));
      setMode(project.harnessMode);
    }
  }

  const issues = [...files.project, ...files.global].flatMap((f) => f.issues.map((i) => ({ ...i, file: f })));
  const sectionOf = (kind: string): HarnessSection => (kind === 'memory' ? 'memory' : kind === 'skill' || kind === 'command' ? 'skills' : 'settings');
  const items = map?.items ?? [];
  const memory = items.filter((i) => i.group === 'memory');
  const skills = items.filter((i) => i.group === 'skill');
  const hooks = items.filter((i) => i.group === 'hook');
  const extras = items.filter((i) => i.group === 'mcp' || i.group === 'plugin');
  const rootMissing = memory.some((i) => i.key === 'project:CLAUDE.md' && !i.exists) && !memory.some((i) => i.key?.startsWith('project:') && i.exists && i.load === 'always');

  const askAbout = (i: MapItem) => setAsk({
    projectId: project.id,
    title: `${i.label} 고치기`,
    request: i.group === 'memory' && !i.exists
      ? '이 프로젝트를 살펴보고 CLAUDE.md를 만들어줘. 60줄 이내로 프로젝트 한 줄 설명, 구조, 빌드·테스트 명령, 지켜야 할 규칙만 적어줘.'
      : `${i.label}을(를) 고쳐줘: `,
    keys: i.key ? [i.key] : [],
  });

  const row = (i: MapItem, open?: () => void) => (
    <li key={i.id} data-testid={`map-${i.group}`} className={`flex items-start gap-3 px-3 py-2 rounded-md ${i.exists ? '' : 'bg-amber-950/30'} ${i.parent ? 'ml-5' : ''}`}>
      <div className="flex-1 min-w-0 space-y-0.5">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`text-[15px] ${i.exists ? 'text-zinc-100' : 'text-amber-200'} font-mono [overflow-wrap:anywhere]`}>{i.label}</span>
          <span className={`badge ${ORIGIN[i.source].cls}`}>{ORIGIN[i.source].label}</span>
          {LOAD[i.load] && <span className="badge bg-zinc-800 text-zinc-300">{LOAD[i.load]}</span>}
          {i.changedOutsideApp && <span className="badge bg-amber-950 text-amber-200" title="앱이 마지막으로 쓴 뒤 터미널·편집기·git에서 바뀌었습니다">앱 밖에서 수정됨</span>}
        </div>
        {(i.note || i.group === 'hook') && <div className="text-[13px] text-zinc-400 [overflow-wrap:anywhere]">{i.group === 'hook' ? <code className="font-mono">{(i.detail ?? '').slice(0, 140)}</code> : i.note}</div>}
        {i.group === 'hook' && i.note && <div className="text-[13px] text-zinc-500">{i.note}</div>}
      </div>
      <div className="shrink-0 text-right space-y-0.5">
        {i.tokens > 0 && <div className="text-[13px] text-zinc-300 tabular-nums">{i.load === 'call' ? '설명 ' : ''}약 {i.tokens.toLocaleString()}토큰</div>}
        {i.usage && (
          <div className={`text-[13px] tabular-nums ${i.usage.count === 0 ? 'text-amber-300' : 'text-zinc-400'}`}>
            {i.group === 'hook' ? '발동' : '사용'} {i.usage.count}회{i.usage.last ? ` · ${relativeTime(sqliteTime(i.usage.last))}` : ''}
          </div>
        )}
        {i.mtime && i.group !== 'hook' && <div className="text-[12px] text-zinc-500">수정 {relativeTime(i.mtime)}</div>}
      </div>
      <div className="shrink-0 flex gap-1">
        {open && i.key && i.exists && <Btn kind="ghost" onClick={open} label={`${i.label} 열기`}>열기</Btn>}
        {i.key && <Btn kind="ghost" onClick={() => askAbout(i)} label={`${i.label} Claude에게 맡기기`} testId="map-ask">{i.exists ? '맡기기' : '만들기'}</Btn>}
      </div>
    </li>
  );

  const card = (title: string, sub: string | null, children: React.ReactNode, testId: string, empty?: string) => (
    <section aria-label={title} data-testid={testId} className="card p-4 space-y-2">
      <div className="flex items-baseline gap-3 flex-wrap">
        <h3 className="card-title">{title}</h3>
        {sub && <span className="text-[13px] text-zinc-400">{sub}</span>}
      </div>
      {empty ? <p className="text-[14px] text-zinc-400">{empty}</p> : <ul className="space-y-0.5">{children}</ul>}
    </section>
  );

  const unusedSkills = skills.filter((s) => s.usage && s.usage.count === 0).length;

  return (
    <div className="h-full overflow-y-auto px-4 md:px-6 py-5 space-y-5">
      <SectionHeader title="하네스 지도" sub="이 프로젝트에서 Claude Code가 읽는 것을 읽는 순서대로 보여 줍니다. 고칠 것은 터미널의 Claude에게 맡기고, 바뀐 결과를 여기서 확인합니다.">
        <span className="text-[13px] text-zinc-400">기본 쓰기 위치</span>
        <div role="group" aria-label="쓰기 모드" className="segmented">
          <button aria-pressed={mode === 'personal'} onClick={() => void changeMode('personal')} className={`${mode === 'personal' ? 'bg-violet-950 text-violet-200' : 'text-zinc-400 hover:bg-zinc-800'}`}>개인</button>
          <button aria-pressed={mode === 'team'} onClick={() => void changeMode('team')} className={`${mode === 'team' ? 'bg-blue-950 text-blue-200' : 'text-zinc-400 hover:bg-zinc-800'}`}>팀</button>
        </div>
        <Btn onClick={() => openHarness('bootstrap')}>Bootstrap</Btn>
        <Btn kind="primary" testId="map-ask-free" onClick={() => setAsk({ projectId: project.id, title: 'Claude에게 하네스 수정 맡기기', request: '' })}>Claude에게 맡기기</Btn>
      </SectionHeader>
      {error && <p role="alert" className="text-[14px] text-red-300">{error}</p>}
      {!map && !error && <p className="text-[14px] text-zinc-400">불러오는 중…</p>}

      {map && (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3" data-testid="map-summary">
            <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-1" data-testid="map-tokens">
              <div className="text-[13px] text-zinc-400">세션마다 읽는 양</div>
              <div className="text-[28px] leading-7 font-semibold text-zinc-100">약 {map.totals.alwaysTokens.toLocaleString()}</div>
              <div className="text-[13px] text-zinc-400">토큰 · 지시문과 스킬 설명{map.totals.folderTokens ? ` · 하위 폴더 작업 시 +${map.totals.folderTokens.toLocaleString()}` : ''}</div>
            </div>
            <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-1" data-testid="map-usage">
              <div className="text-[13px] text-zinc-400">최근 {map.totals.usageDays}일 사용</div>
              <div className="text-[28px] leading-7 font-semibold text-zinc-100">{map.totals.sessions}<span className="text-[15px] text-zinc-400 font-normal"> 세션</span></div>
              <div className={`text-[13px] ${unusedSkills ? 'text-amber-300' : 'text-zinc-400'}`}>스킬·명령 {skills.length}개{unusedSkills ? ` · 안 쓴 것 ${unusedSkills}개` : ''}</div>
            </div>
            <button className="text-left bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-1 hover:bg-zinc-800/70" onClick={() => openHarness('settings')} data-testid="map-permissions">
              <div className="text-[13px] text-zinc-400">권한 규칙</div>
              <div className="text-[28px] leading-7 font-semibold text-zinc-100">{map.permissions.allow + map.permissions.ask + map.permissions.deny}</div>
              <div className="text-[13px] text-zinc-400">허용 {map.permissions.allow} · 확인 {map.permissions.ask} · 차단 {map.permissions.deny}{map.permissions.defaultMode ? ` · 기본 ${map.permissions.defaultMode}` : ''}{map.permissions.denials7d !== null ? ` · 이번 주 거부 ${map.permissions.denials7d}회` : ''}</div>
            </button>
          </div>

          {rootMissing && (
            <div className="px-4 py-3 rounded-lg bg-amber-950/40 border border-amber-900 text-[14px] text-amber-100 flex items-center gap-3 flex-wrap" data-testid="map-no-claude-md">
              <span className="flex-1 min-w-[220px]">프로젝트 루트에 CLAUDE.md가 없습니다{memory.some((i) => i.load === 'folder') ? ' (하위 폴더 CLAUDE.md는 그 폴더를 다룰 때만 읽힙니다)' : ''}.</span>
              <Btn kind="primary" onClick={() => setAsk({ projectId: project.id, title: 'CLAUDE.md 만들기', request: '이 프로젝트를 살펴보고 루트 CLAUDE.md를 만들어줘. 60줄 이내로 프로젝트 한 줄 설명, 구조(하위 앱), 빌드·테스트 명령, 지켜야 할 규칙만 적고, 하위 폴더 CLAUDE.md와 겹치는 내용은 빼줘.', keys: ['project:CLAUDE.md'] })}>Claude로 만들기</Btn>
              <Btn onClick={() => openHarness('bootstrap')}>템플릿으로 만들기</Btn>
            </div>
          )}

          {card('지시문', '세션 시작 때 읽힘 · 위에서 아래 순서', memory.map((i) => row(i, i.key ? () => openHarness('memory', i.key) : undefined)), 'map-memory-card')}
          {card('스킬·명령', '이름과 설명만 항상 보이고, 본문은 부를 때 읽힘 · 사용 횟수는 실행기록 기준', skills.map((i) => row(i, () => openHarness('skills', i.key))), 'map-skill-card', skills.length ? undefined : '스킬·명령이 없습니다.')}
          {card('훅', '컨텍스트에는 안 들어가고 도구 실행 전후에 돕니다', hooks.map((i) => row(i, () => openHarness('hooks'))), 'map-hook-card', hooks.length ? undefined : '등록된 훅이 없습니다.')}
          {extras.length > 0 && card('MCP 서버·플러그인', '읽기만 합니다', extras.map((i) => row(i)), 'map-extra-card')}
          {map.errors.length > 0 && <div role="alert" className="text-[14px] text-red-300">{map.errors.map((e) => `${e.key}: ${e.message}`).join(' · ')}</div>}
        </>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,360px),1fr))] gap-3">
        <section aria-labelledby="ov-issues" className="card p-4 space-y-3">
          <h3 id="ov-issues" className="card-title">확인할 것</h3>
          {issues.length === 0 && <p className="text-[14px] text-zinc-400">경고가 없습니다.</p>}
          {issues.slice(0, 8).map((i, idx) => (
            <button key={idx} onClick={() => openHarness(sectionOf(i.file.kind), i.file.key)} data-testid="overview-issue"
              className={`block w-full text-left px-3 py-2 rounded-md text-[14px] ${i.level === 'error' ? 'bg-red-950/60 text-red-200' : 'bg-amber-950/40 text-amber-100'}`}>
              <span className="font-mono text-[13px] opacity-80">{i.file.rel}{i.line ? `:${i.line}` : ''}</span> · {i.message}
            </button>
          ))}
        </section>
        <section aria-labelledby="ov-recent" className="card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 id="ov-recent" className="card-title">앱에서 바꾼 내용</h3>
            <button onClick={() => openHarness('history')} className="text-[14px] text-blue-300 hover:text-blue-200">전체</button>
          </div>
          {changes.length === 0 && <p className="text-[14px] text-zinc-400">아직 앱에서 바꾼 내용이 없습니다. 터미널에서 바뀐 파일은 위 지도에 "앱 밖에서 수정됨"과 수정 시각으로 보입니다.</p>}
          {changes.map((c) => (
            <div key={c.id} className="flex items-center gap-2 text-[14px]">
              <span className="text-zinc-400 w-16 shrink-0">{relativeTime(sqliteTime(c.at))}</span>
              <span className="flex-1 min-w-0 truncate text-zinc-200">{c.reason}</span>
              <span className="font-mono text-[12px] text-zinc-400 truncate max-w-[40%]">{c.key.replace(/^[a-z]+:/, '')}</span>
              <span className="text-[12px] text-zinc-400 shrink-0">{SOURCE_LABEL[c.source] ?? c.source}</span>
            </div>
          ))}
        </section>
      </div>
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

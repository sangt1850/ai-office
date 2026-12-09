import { useEffect, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../../api/client';
import { useSettingsStore, type OfficeSettings as Office, type OfficeTheme, type OfficeTime } from '../../stores/settings';
import { OfficeScene } from './OfficeScene';

const THEMES: { value: OfficeTheme; label: string; hint: string }[] = [
  { value: 'office', label: '사무실', hint: '사람 · 일하면 책상에서 코딩' },
  { value: 'dog', label: '강아지', hint: '강아지 · 일하면 공놀이·터널' },
  { value: 'cat', label: '고양이', hint: '고양이 · 일하면 사냥·캣휠' },
];

const TIMES: { value: OfficeTime; label: string }[] = [
  { value: 'auto', label: '자동 (실제 시각)' },
  { value: 'day', label: '낮' },
  { value: 'night', label: '밤' },
];

const MOTIONS: { value: Office['motion']; label: string }[] = [
  { value: 'on', label: '항상 움직임' },
  { value: 'system', label: '시스템 설정 따름' },
  { value: 'off', label: '멈춤' },
];

const LABELS: { value: Office['label']; label: string }[] = [
  { value: 'project-terminal', label: '프로젝트·번호' },
  { value: 'project', label: '프로젝트만' },
];

function choiceClass(on: boolean): string {
  return `rounded-lg border px-3 py-2.5 text-left transition-colors
    ${on ? 'border-violet-500 bg-violet-950/40' : 'border-zinc-700 bg-zinc-800 hover:border-zinc-500'}`;
}

export function OfficeSettings() {
  const office = useSettingsStore((s) => s.office);
  const update = useSettingsStore((s) => s.updateOffice);
  const [projects, setProjects] = useState<Project[]>([]);
  useEffect(() => { api<Project[]>('/api/projects').then(setProjects).catch(() => {}); }, []);

  const picked = office.projects === 'all' ? null : new Set(office.projects);
  function toggleProject(id: string) {
    const next = new Set(picked ?? projects.map((p) => p.id));
    if (next.has(id)) next.delete(id); else next.add(id);
    update({ projects: [...next] });
  }

  return (
    <div className="max-w-[720px] space-y-6" data-testid="office-settings">
      <div>
        <div className="field-label">테마</div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2" role="radiogroup" aria-label="오피스 테마">
          {THEMES.map((t) => {
            const on = office.theme === t.value;
            return (
              <button key={t.value} role="radio" aria-checked={on} data-testid={`office-theme-${t.value}`}
                onClick={() => update({ theme: t.value })} className={choiceClass(on)}>
                <div className="text-[15px] font-medium text-zinc-100">{t.label}</div>
                <div className="text-[13px] text-zinc-400">{t.hint}</div>
              </button>
            );
          })}
        </div>
        {/* Live preview of the chosen theme only (one render loop, not three) */}
        <div className="mt-3 rounded-lg overflow-hidden border border-zinc-700 aspect-video" data-testid="office-preview">
          <OfficeScene theme={office.theme} time={office.time} motion={office.motion} demo fit="room" label="오피스 미리보기" />
        </div>
        <p className="mt-1.5 text-[13px] text-zinc-500">미리보기는 상태를 자동으로 돌려 보여 줍니다. 오피스 화면에서는 실제 터미널 상태를 따릅니다.</p>
      </div>

      <div>
        <div className="field-label">시간대</div>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="시간대">
          {TIMES.map((t) => (
            <button key={t.value} role="radio" aria-checked={office.time === t.value} data-testid={`office-time-${t.value}`}
              onClick={() => update({ time: t.value })} className={`${choiceClass(office.time === t.value)} text-[14px] text-zinc-100`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="field-label">움직임</div>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="움직임">
          {MOTIONS.map((m) => (
            <button key={m.value} role="radio" aria-checked={office.motion === m.value} data-testid={`office-motion-${m.value}`}
              onClick={() => update({ motion: m.value })} className={`${choiceClass(office.motion === m.value)} text-[14px] text-zinc-100`}>
              {m.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[13px] text-zinc-500">시스템 설정 따름은 Windows의 애니메이션 효과(동작 줄이기)가 꺼져 있으면 잠깐 그린 뒤 멈춥니다.</p>
      </div>

      <div>
        <div className="field-label">이름표</div>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="이름표">
          {LABELS.map((l) => (
            <button key={l.value} role="radio" aria-checked={office.label === l.value} data-testid={`office-label-${l.value}`}
              onClick={() => update({ label: l.value })} className={`${choiceClass(office.label === l.value)} text-[14px] text-zinc-100`}>
              {l.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="field-label">표시할 프로젝트</div>
        <p className="text-[13px] text-zinc-500 mb-2">고른 프로젝트의 터미널마다 캐릭터가 한 명씩 앉습니다. 10개를 넘으면 캐릭터가 더 늘어납니다.</p>
        <div className="flex flex-wrap gap-2 mb-3" role="radiogroup" aria-label="표시할 프로젝트">
          <button role="radio" aria-checked={picked === null} data-testid="office-projects-all"
            onClick={() => update({ projects: 'all' })} className={`${choiceClass(picked === null)} text-[14px] text-zinc-100`}>전체</button>
          <button role="radio" aria-checked={picked !== null} data-testid="office-projects-pick"
            onClick={() => { if (picked === null) update({ projects: projects.map((p) => p.id) }); }}
            className={`${choiceClass(picked !== null)} text-[14px] text-zinc-100`}>직접 고르기</button>
        </div>
        {picked !== null && (
          <ul className="space-y-1" aria-label="프로젝트 선택">
            {projects.map((p) => (
              <li key={p.id}>
                <label className="flex items-center gap-2.5 h-9 px-2 rounded-md hover:bg-zinc-800 text-[14px] text-zinc-200 cursor-pointer">
                  <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggleProject(p.id)} data-testid={`office-project-${p.name}`} />
                  {p.name}
                </label>
              </li>
            ))}
            {projects.length === 0 && <li className="text-[13px] text-zinc-500">등록된 프로젝트가 없습니다</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import type { Account, Project } from '@ai-office/shared';
import { api } from '../api/client';
import { useHarnessFiles } from './harness/HarnessView';
import { MemoryEditor } from './harness/MemoryEditor';
import { SkillsView } from './harness/SkillsView';
import { SettingsPerm } from './harness/SettingsPerm';
import { HistoryView } from './harness/HistoryView';
import type { Target } from '../lib/harness';
import { LibraryView } from './LibraryView';

type Section = 'memory' | 'skills' | 'settings' | 'history' | 'library';
const MENU: Array<{ id: Section; label: string }> = [
  { id: 'memory', label: 'CLAUDE.md' },
  { id: 'skills', label: '스킬' },
  { id: 'settings', label: '설정·권한' },
  { id: 'history', label: '변경 이력' },
  { id: 'library', label: '내 라이브러리' },
];

/** 내 하네스: the global (~/.claude) layer of one account. */
export function GlobalView() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [accountId, setAccountId] = useState<string>('');
  const [section, setSection] = useState<Section>('memory');

  useEffect(() => {
    api<Account[]>('/api/accounts').then((a) => {
      setAccounts(a);
      const def = a.find((x) => x.isDefault) ?? a[0];
      if (def) setAccountId(def.id);
    }).catch(() => {});
    api<Project[]>('/api/projects').then(setProjects).catch(() => {});
  }, []);

  const target: Target = accountId ? { accountId } : {};
  const { files, error, reload } = useHarnessFiles(target);
  const acct = accounts.find((a) => a.id === accountId);
  const usedBy = projects.filter((p) => (p.accountId ?? accounts.find((a) => a.isDefault)?.id ?? null) === (accountId || null) || (!accountId && !p.accountId));

  return (
    <div className="flex-1 flex flex-col h-full bg-zinc-900 overflow-hidden">
      <header className="px-6 pt-5 pb-3 border-b border-zinc-800 space-y-1.5">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-[20px] font-semibold text-zinc-100 flex-1">내 하네스</h1>
          {accounts.length > 0 && (
            <label className="flex items-center gap-2 text-[13px] text-zinc-400">계정
              <select aria-label="계정" value={accountId} onChange={(e) => setAccountId(e.target.value)} className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-[13px] text-zinc-100">
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isDefault ? ' (기본)' : ''}</option>)}
              </select>
            </label>
          )}
        </div>
        <p className="text-[13px] text-zinc-400" data-testid="global-desc">
          전역 폴더 <code className="font-mono">{files?.configDir ?? '...'}</code>의 설정입니다. 이 계정으로 실행하는 프로젝트에 모두 적용됩니다
          {usedBy.length > 0 ? `: ${usedBy.map((p) => p.name).join(', ')}` : ''}.
          {acct?.authType === 'api_key' && ' (API 키 계정은 기본 전역 폴더를 씁니다)'}
        </p>
      </header>
      <div className="flex flex-1 min-h-0">
        <nav aria-label="내 하네스 메뉴" className="w-[180px] shrink-0 border-r border-zinc-800 p-2.5 flex flex-col gap-0.5">
          {MENU.map((m) => (
            <button key={m.id} onClick={() => setSection(m.id)} aria-current={section === m.id ? 'page' : undefined} data-testid={`global-nav-${m.id}`}
              className={`px-3 py-2 rounded-md text-left text-[14px] ${section === m.id ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-300 hover:bg-zinc-900'}`}>{m.label}</button>
          ))}
        </nav>
        <div className="flex-1 min-w-0 min-h-0">
          {error && <div role="alert" className="m-4 px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{error}</div>}
          {files && (
            <div key={accountId} className="h-full">
              {section === 'memory' && <MemoryEditor target={target} layer="global" files={files} reload={reload} />}
              {section === 'skills' && <SkillsView target={target} layer="global" files={files} reload={reload} />}
              {section === 'settings' && <SettingsPerm target={target} layer="global" files={files} reload={reload} />}
              {section === 'history' && <HistoryView target={target} files={files} />}
              {section === 'library' && <LibraryView />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

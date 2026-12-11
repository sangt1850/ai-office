import { useEffect, useState } from 'react';
import type { Account, Project } from '@ai-office/shared';
import { api } from '../api/client';
import { useHarnessFiles } from './harness/HarnessView';
import { MemoryEditor } from './harness/MemoryEditor';
import { SkillsView } from './harness/SkillsView';
import { SettingsPerm } from './harness/SettingsPerm';
import { HistoryView } from './harness/HistoryView';
import type { Target } from '../lib/harness';
import { AccountsCompare } from './harness/AccountsCompare';

type Section = 'memory' | 'skills' | 'settings' | 'history' | 'accounts';
const MENU: Array<{ id: Section; label: string }> = [
  { id: 'memory', label: 'CLAUDE.md' },
  { id: 'skills', label: '스킬' },
  { id: 'settings', label: '설정·권한' },
  { id: 'history', label: '변경 이력' },
  { id: 'accounts', label: '계정 비교' },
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
      <header className="shrink-0 px-4 md:px-6 py-5 border-b border-zinc-800 space-y-1">
        <div className="flex items-center gap-x-4 gap-y-2 flex-wrap min-h-8">
          <h1 className="text-[22px] leading-6 font-semibold text-zinc-100 flex-1">내 하네스</h1>
          {accounts.length > 0 && (
            <label className="flex items-center gap-2 text-[14px] text-zinc-400 min-w-0">계정
              <select aria-label="계정" value={accountId} onChange={(e) => setAccountId(e.target.value)} className="field">
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isDefault ? ' (기본)' : ''}</option>)}
              </select>
            </label>
          )}
        </div>
        <p className="text-[14px] text-zinc-400" data-testid="global-desc">
          전역 폴더 <code className="font-mono break-all">{files?.configDir ?? '...'}</code>의 설정입니다. 이 계정으로 실행하는 프로젝트에 모두 적용됩니다
          {usedBy.length > 0 ? `: ${usedBy.map((p) => p.name).join(', ')}` : ''}.
          {acct?.authType === 'api_key' && ' (API 키 계정은 기본 전역 폴더를 씁니다)'}
        </p>
      </header>
      <div className="flex flex-col lg:flex-row flex-1 min-h-0">
        <nav aria-label="내 하네스 메뉴" className="w-full lg:w-[200px] shrink-0 border-b lg:border-b-0 lg:border-r border-zinc-800 p-2 flex lg:flex-col gap-0.5 overflow-x-auto no-scrollbar lg:overflow-x-hidden lg:overflow-y-auto">
          {MENU.map((m) => (
            <button key={m.id} onClick={() => setSection(m.id)} aria-current={section === m.id ? 'page' : undefined} data-testid={`global-nav-${m.id}`}
              className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-3 py-2 min-h-9 rounded-md text-left text-[15px] ${section === m.id ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-300 hover:bg-zinc-900'}`}>{m.label}</button>
          ))}
        </nav>
        <div className="flex-1 min-w-0 min-h-0">
          {error && <div role="alert" className="mx-4 md:mx-6 my-5 px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>}
          {files && (
            <div key={accountId} className="h-full">
              {section === 'memory' && <MemoryEditor target={target} layer="global" files={files} reload={reload} />}
              {section === 'skills' && <SkillsView target={target} layer="global" files={files} reload={reload} />}
              {section === 'settings' && <SettingsPerm target={target} layer="global" files={files} reload={reload} />}
              {section === 'history' && <HistoryView target={target} files={files} />}
              {section === 'accounts' && <AccountsCompare />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

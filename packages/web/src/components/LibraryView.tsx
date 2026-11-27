import { useCallback, useEffect, useState } from 'react';
import type { Project } from '@ai-office/shared';
import { api } from '../api/client';
import { apiError } from '../lib/harness';
import { relativeTime } from '../lib/format';
import { useApply, Btn } from './harness/common';

interface Item { kind: 'skill' | 'rule'; name: string; text: string; savedAt: string }
const KIND: Record<Item['kind'], string> = { skill: '스킬', rule: '규칙' };

/** 내 라이브러리: reusable skills and rules copied into projects with diff approval. */
export function LibraryView() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [target, setTarget] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleText, setRuleText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { open, dialog } = useApply(target ? { projectId: target } : {}, 0);

  const load = useCallback(() => { api<Item[]>('/api/library').then(setItems).catch((e) => setError(apiError(e).message)); }, []);
  useEffect(() => {
    load();
    api<Project[]>('/api/projects').then((p) => { setProjects(p); setTarget(p[0]?.id ?? ''); }).catch(() => {});
  }, [load]);

  async function copy(i: Item) {
    setError(null);
    setDone(null);
    try {
      const pv = await api<{ key: string; before: string; after: string; hash: string; scope: 'team' | 'personal' }>(`/api/library/${i.kind}/${i.name}/preview`, { method: 'POST', body: JSON.stringify({ projectId: target }) });
      const proj = projects.find((p) => p.id === target);
      open({
        title: `${KIND[i.kind]} ${i.name} → ${proj?.name ?? ''}`,
        reason: `라이브러리에서 복사: ${i.name}`,
        files: [{ key: pv.key, file: `${proj?.name ?? ''} · ${pv.key.replace(/^[a-z]+:/, '')}`, scope: pv.scope, before: pv.before, after: pv.after, text: pv.after, expectedHash: pv.hash }],
        onDone: () => setDone(`${proj?.name ?? ''}에 ${i.name}을(를) 복사했습니다`),
      });
    } catch (e) { setError(apiError(e).message); }
  }

  async function remove(i: Item) {
    await api(`/api/library/${i.kind}/${i.name}`, { method: 'DELETE' }).catch((e) => setError(apiError(e).message));
    load();
  }

  async function addRule() {
    setError(null);
    try {
      await api('/api/library', { method: 'POST', body: JSON.stringify({ kind: 'rule', name: ruleName.trim(), text: ruleText.trim() }) });
      setRuleName(''); setRuleText('');
      load();
    } catch (e) { setError(apiError(e).message); }
  }

  return (
    <div className="h-full overflow-y-auto p-6 space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-0">
          <h2 className="text-[19px] font-semibold text-zinc-100">내 라이브러리</h2>
          <p className="text-[13px] text-zinc-400">잘 만든 스킬·규칙을 저장해 두고 다른 프로젝트에 복사합니다. 스킬은 편집 화면의 "라이브러리에 저장"으로 넣습니다.</p>
        </div>
        <label className="flex items-center gap-2 text-[13px] text-zinc-400">복사할 프로젝트
          <select aria-label="복사할 프로젝트" value={target} onChange={(e) => setTarget(e.target.value)} className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-[13px] text-zinc-100">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{error}</div>}
      {done && <div role="status" className="px-3 py-2 rounded-lg bg-emerald-950 border border-emerald-800 text-[13px] text-emerald-100">{done}</div>}
      <div className="flex gap-2 flex-wrap items-center bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2.5">
        <span className="text-[13px] text-zinc-300">규칙 저장</span>
        <input aria-label="규칙 이름" value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="commit-en" className="w-40 bg-zinc-950 border border-zinc-700 rounded-md px-2.5 py-1.5 font-mono text-[13px] text-zinc-100" />
        <input aria-label="규칙 문장" value={ruleText} onChange={(e) => setRuleText(e.target.value)} placeholder="커밋 메시지는 영어로 쓴다" className="flex-1 min-w-[200px] bg-zinc-950 border border-zinc-700 rounded-md px-2.5 py-1.5 text-[13px] text-zinc-100" />
        <Btn onClick={() => void addRule()} disabled={!ruleName.trim() || !ruleText.trim()}>저장</Btn>
      </div>
      <ul className="space-y-2">
        {items?.length === 0 && <li className="text-[13px] text-zinc-500">라이브러리가 비어 있습니다.</li>}
        {items?.map((i) => (
          <li key={`${i.kind}:${i.name}`} className="flex items-center gap-3 bg-zinc-900 border border-zinc-800 rounded-lg px-3.5 py-2.5" data-testid="library-item">
            <span className="text-[12px] text-zinc-400 w-14 shrink-0">{KIND[i.kind]}</span>
            <span className="font-mono text-[13px] text-zinc-100 shrink-0">{i.name}</span>
            <span className="flex-1 min-w-0 text-[12px] text-zinc-500 truncate">{i.kind === 'rule' ? i.text.trim() : i.text.split('\n').find((l) => l.startsWith('description:'))?.replace('description:', '').trim()}</span>
            <span className="text-[11px] text-zinc-500 shrink-0">{relativeTime(i.savedAt)}</span>
            <Btn onClick={() => void copy(i)} disabled={!target}>복사</Btn>
            <Btn kind="ghost" label={`${i.name} 라이브러리에서 삭제`} onClick={() => void remove(i)}>삭제</Btn>
          </li>
        ))}
      </ul>
      {dialog}
    </div>
  );
}

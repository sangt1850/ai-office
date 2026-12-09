import { useEffect, useState } from 'react';
import { harnessApi, apiError, type CheckResult, type Effective, type FileList, type FileView, type Target } from '../../lib/harness';
import { CodeArea, IssueList, useApply, toScope, Btn, SectionHeader } from './common';

interface Props { target: Target; layer: 'project' | 'global'; files: FileList; reload(): void }

const DECISION_LABEL: Record<CheckResult['decision'], string> = { allow: '허용', ask: '물어봄', deny: '차단', default: '규칙 없음 (기본: 물어봄)' };
const DECISION_CLASS: Record<CheckResult['decision'], string> = {
  allow: 'bg-emerald-950 border-emerald-800 text-emerald-100',
  ask: 'bg-amber-950/60 border-amber-800 text-amber-100',
  deny: 'bg-red-950 border-red-800 text-red-100',
  default: 'bg-zinc-900 border-zinc-700 text-zinc-200',
};

export function SettingsPerm({ target, layer, files, reload }: Props) {
  const [eff, setEff] = useState<Effective | null>(null);
  const [tab, setTab] = useState<'form' | 'raw'>('form');
  const [newKind, setNewKind] = useState<'allow' | 'ask' | 'deny'>('allow');
  const [newRule, setNewRule] = useState('');
  const editable = layer === 'project'
    ? ['project:.claude/settings.local.json', 'project:.claude/settings.json']
    : ['global:settings.json'];
  const [newFile, setNewFile] = useState(editable[0]!);
  const [checkInput, setCheckInput] = useState('');
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { open, dialog } = useApply(target, files.runningTerminals);

  const load = () => { harnessApi.effective(target).then(setEff).catch((e) => setError(apiError(e).message)); };
  useEffect(load, [files]); // eslint-disable-line react-hooks/exhaustive-deps

  const fileLabel = (k: string) => (k === 'project:.claude/settings.local.json' ? '개인 settings.local.json' : k === 'project:.claude/settings.json' ? '프로젝트 settings.json' : '전역 settings.json');
  const scopeOfKey = (k: string) => toScope((files.project.find((f) => f.key === k) ?? files.global.find((f) => f.key === k))?.scope ?? (k.startsWith('global:') ? 'global' : k.includes('local') ? 'personal' : 'team'));

  async function ruleChange(action: 'add' | 'remove', kind: 'allow' | 'ask' | 'deny', rule: string, key: string) {
    setError(null);
    try {
      const pv = await harnessApi.rulePreview(target, key, action, kind, rule);
      open({
        title: action === 'add' ? `권한 규칙 추가: ${kind} ${rule}` : `권한 규칙 삭제: ${kind} ${rule}`,
        reason: action === 'add' ? `${kind} 규칙 추가 ${rule}` : `${kind} 규칙 삭제 ${rule}`,
        files: [{ key, file: fileLabel(key), scope: scopeOfKey(key), before: pv.before, after: pv.after, text: pv.after, expectedHash: pv.hash }],
        onDone: () => { if (action === 'add') setNewRule(''); reload(); load(); },
      });
    } catch (e) {
      setError(apiError(e).message);
    }
  }

  async function check() {
    if (!checkInput.trim()) return;
    try { setCheckResult(await harnessApi.check(target, checkInput.trim())); } catch (e) { setError(apiError(e).message); }
  }

  return (
    <div className="h-full overflow-y-auto px-4 md:px-6 py-5 space-y-6">
      <SectionHeader title="설정 · 권한" sub={layer === 'project' ? '전역 → 프로젝트 → 개인 파일을 합친 결과입니다. deny가 ask, allow보다 먼저 판정됩니다.' : '전역 settings.json (이 계정의 모든 프로젝트에 적용)'}>
        <div role="tablist" className="segmented">
          <button role="tab" aria-selected={tab === 'form'} onClick={() => setTab('form')}>폼</button>
          <button role="tab" aria-selected={tab === 'raw'} onClick={() => setTab('raw')}>파일별 원문</button>
        </div>
      </SectionHeader>
      {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>}
      {eff?.errors.map((e) => <div key={e.key} role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{fileLabel(e.key)}: JSON 오류 {e.message} (원문 탭에서 고치세요)</div>)}

      {tab === 'form' && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,460px),1fr))] gap-4 items-start">
          <section aria-labelledby="perm-h" className="card p-4 space-y-3">
            <h3 id="perm-h" className="card-title">권한 규칙</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-[14px] min-w-[460px]">
                <thead><tr className="text-left text-zinc-400"><th className="h-9 py-2 px-3 text-[13px] font-medium">판정</th><th className="h-9 py-2 px-3 text-[13px] font-medium">규칙</th><th className="h-9 py-2 px-3 text-[13px] font-medium">파일</th><th className="w-8"><span className="sr-only">삭제</span></th></tr></thead>
                <tbody>
                  {eff?.rules.map((r, i) => {
                    const canEdit = editable.includes(r.sourceKey);
                    return (
                      <tr key={i} className="border-t border-zinc-800" data-testid="perm-rule">
                        <td className={`py-2.5 px-3 ${r.kind === 'deny' ? 'text-red-300' : r.kind === 'ask' ? 'text-amber-300' : 'text-emerald-300'}`}>{r.kind}</td>
                        <td className="py-2.5 px-3 font-mono break-words">{r.rule}</td>
                        <td className="py-2.5 px-3 text-zinc-400">{r.sourceLabel}{!canEdit && <span className="text-[12px]"> (잠김)</span>}</td>
                        <td className="py-2.5 px-3 text-right">
                          {canEdit && <button aria-label={`${r.rule} 삭제`} onClick={() => void ruleChange('remove', r.kind, r.rule, r.sourceKey)} className="text-zinc-400 hover:text-red-300">✕</button>}
                        </td>
                      </tr>
                    );
                  })}
                  {eff && eff.rules.length === 0 && <tr><td colSpan={4} className="py-2.5 px-3 text-zinc-400">권한 규칙이 없습니다.</td></tr>}
                  <tr className="border-t border-zinc-800 bg-emerald-950/20">
                    <td className="py-2 px-3">
                      <select aria-label="판정" value={newKind} onChange={(e) => setNewKind(e.target.value as 'allow' | 'ask' | 'deny')} className="field field-sm">
                        <option value="allow">allow</option><option value="ask">ask</option><option value="deny">deny</option>
                      </select>
                    </td>
                    <td className="py-2 px-3">
                      <input aria-label="새 규칙" value={newRule} onChange={(e) => setNewRule(e.target.value)} placeholder="Bash(pnpm lint)" onKeyDown={(e) => { if (e.key === 'Enter' && newRule.trim()) void ruleChange('add', newKind, newRule.trim(), newFile); }}
                        className="field field-sm w-full font-mono" />
                    </td>
                    <td className="py-2 px-3">
                      <select aria-label="저장할 파일" value={newFile} onChange={(e) => setNewFile(e.target.value)} className="field field-sm w-full max-w-[220px]">
                        {editable.map((k) => <option key={k} value={k}>{fileLabel(k)}</option>)}
                      </select>
                    </td>
                    <td className="py-2 px-3"><button aria-label="규칙 추가" disabled={!newRule.trim()} onClick={() => void ruleChange('add', newKind, newRule.trim(), newFile)} className="text-emerald-300 disabled:opacity-30">＋</button></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-[13px] text-zinc-400 [overflow-wrap:anywhere]">예: <code className="font-mono">Bash(npm run test *)</code>, <code className="font-mono">Bash(git push:*)</code>, <code className="font-mono">Read(./.env)</code>, <code className="font-mono">WebFetch(domain:example.com)</code></p>
          </section>

          <div className="space-y-4">
            <section aria-labelledby="check-h" className="card p-4 space-y-3">
              <h3 id="check-h" className="card-title">명령 검사</h3>
              <div className="flex gap-2">
                <input aria-label="검사할 명령" value={checkInput} onChange={(e) => setCheckInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void check(); }} placeholder="Bash(git push origin main)"
                  className="field flex-1 min-w-0 font-mono" />
                <Btn onClick={() => void check()} disabled={!checkInput.trim()}>검사</Btn>
              </div>
              {checkResult && (
                <div data-testid="check-result" className={`px-3 py-2 rounded-lg border text-[14px] ${DECISION_CLASS[checkResult.decision]}`}>
                  {DECISION_LABEL[checkResult.decision]}{checkResult.rule && <> · {checkResult.rule.sourceLabel}의 <code className="font-mono">{checkResult.rule.kind} {checkResult.rule.rule}</code></>}
                </div>
              )}
            </section>
            <section aria-labelledby="vals-h" className="card p-4 space-y-3">
              <h3 id="vals-h" className="card-title">그 밖의 설정</h3>
              {eff?.defaultMode && <div className="text-[14px] text-zinc-300">권한 모드: <code className="font-mono">{eff.defaultMode}</code></div>}
              {eff?.values.length === 0 && <p className="text-[14px] text-zinc-400">없음</p>}
              {eff?.values.map((v) => (
                <div key={v.key} className="text-[14px] flex flex-wrap gap-x-3 gap-y-0.5 items-baseline">
                  <code className="font-mono text-zinc-200 shrink-0 max-w-full break-all">{v.key}</code>
                  <span className="font-mono text-zinc-400 truncate flex-1 min-w-0">{JSON.stringify(v.value)}</span>
                  <span className="text-[13px] text-zinc-400 shrink-0">{v.sourceLabel}{v.overridden.length ? ` (덮어씀: ${v.overridden.map((o) => o.sourceLabel).join(', ')})` : ''}</span>
                </div>
              ))}
              <p className="text-[13px] text-zinc-400">모델·env 같은 값은 파일별 원문 탭에서 고칩니다. 폼에 없는 키도 그대로 보존됩니다.</p>
            </section>
          </div>
        </div>
      )}

      {tab === 'raw' && <RawSettings target={target} keys={editable} files={files} reload={() => { reload(); load(); }} label={fileLabel} />}
      {dialog}
    </div>
  );
}

function RawSettings({ target, keys, files, reload, label }: { target: Target; keys: string[]; files: FileList; reload(): void; label(k: string): string }) {
  const [key, setKey] = useState(keys[0]!);
  const [file, setFile] = useState<FileView | null>(null);
  const [text, setText] = useState('');
  const [issues, setIssues] = useState<FileView['issues']>([]);
  const { open, dialog } = useApply(target, files.runningTerminals);

  const load = () => {
    // A late response must not wipe what the user typed meanwhile
    const started = text;
    harnessApi.file(target, key).then((f) => { setFile(f); setText((cur) => (cur === started ? f.text : cur)); setIssues(f.issues); }).catch(() => {});
  };
  useEffect(load, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setTimeout(() => { harnessApi.validate(target, key, text).then((r) => setIssues(r.issues)).catch(() => {}); }, 300);
    return () => clearTimeout(t);
  }, [text, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasError = issues.some((i) => i.level === 'error' && i.message.startsWith('JSON'));
  return (
    <div className="space-y-3">
      <div className="flex gap-2 items-center flex-wrap">
        {keys.map((k) => (
          <button key={k} onClick={() => setKey(k)} aria-pressed={k === key} className={`inline-flex items-center h-9 md:h-8 px-3 rounded-md text-[14px] whitespace-nowrap ${k === key ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-900'}`}>{label(k)}</button>
        ))}
        <div className="ml-auto flex gap-2">
          <Btn kind="ghost" disabled={!file || text === file.text} onClick={() => file && setText(file.text)}>되돌리기</Btn>
          <Btn kind="primary" disabled={!file || text === file.text || hasError} onClick={() => file && open({
            title: `${label(key)} 저장`, reason: '설정 파일 직접 수정',
            files: [{ key, file: file.abs, scope: toScope(file.scope), before: file.text, after: text, text, expectedHash: file.hash }],
            onDone: () => { load(); reload(); },
          })}>변경 확인</Btn>
        </div>
      </div>
      <CodeArea label="설정 원문" value={text} onChange={setText} issues={issues} minRows={20} />
      <IssueList issues={issues} />
      {dialog}
    </div>
  );
}

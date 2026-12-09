import { useEffect, useMemo, useState } from 'react';
import { harnessApi, apiError, parseDoc, buildDoc, EMPTY_HASH, type FileList, type FileView, type Target } from '../../lib/harness';
import { ScopeBadge } from '../DiffDialog';
import { CodeArea, IssueList, useApply, toScope, Btn, SectionHeader } from './common';
import { AssistPanel } from './AssistPanel';
import { useUsage } from '../../lib/usage';
import { api } from '../../api/client';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

interface Props { target: Target; layer: 'project' | 'global'; files: FileList; reload(): void }

export function SkillsView({ target, layer, files, reload }: Props) {
  const own = (layer === 'project' ? files.project : files.global).filter((f) => f.kind === 'skill');
  const inherited = layer === 'project' ? files.global.filter((f) => f.kind === 'skill') : [];
  const ownCommands = (layer === 'project' ? files.project : files.global).filter((f) => f.kind === 'command');
  const inheritedCommands = layer === 'project' ? files.global.filter((f) => f.kind === 'command') : [];
  const [selected, setSelected] = useState<string | null>(own[0]?.key ?? ownCommands[0]?.key ?? inherited[0]?.key ?? inheritedCommands[0]?.key ?? null);
  const [creating, setCreating] = useState(false);
  const [phonePane, setPhonePane] = useState<'list' | 'detail'>('list');
  const usage = useUsage(target.projectId);

  return (
    <div className="flex h-full min-h-0">
      <section aria-label="스킬 목록" className={`${phonePane === 'detail' ? 'hidden md:block' : ''} w-full md:w-[300px] shrink-0 md:border-r border-zinc-800 p-2 overflow-y-auto space-y-0.5`}>
        <div className="flex items-center gap-2 pl-3 pb-2">
          <h2 className="text-[17px] font-semibold text-zinc-100 flex-1">스킬</h2>
          <Btn onClick={() => { setCreating(true); setSelected(null); setPhonePane('detail'); }}>새 스킬</Btn>
        </div>
        <div className="px-3 text-[13px] text-zinc-400">{layer === 'project' ? '이 프로젝트' : '전역'}</div>
        {own.length === 0 && <p className="px-3 text-[14px] text-zinc-400">스킬이 없습니다.</p>}
        {own.map((f) => (
          <button key={f.key} data-testid={`skill-${f.name}`} onClick={() => { setCreating(false); setSelected(f.key); setPhonePane('detail'); }} aria-pressed={selected === f.key && !creating}
            className={`w-full text-left px-3 py-2 rounded-md border flex items-center gap-2 ${selected === f.key && !creating ? 'bg-slate-800 border-blue-500' : 'border-transparent hover:bg-zinc-900'}`}>
            <span className="font-mono text-[14px] text-zinc-100 min-w-0 truncate">/{f.name}</span>
            <ScopeBadge scope={toScope(f.scope)} />
            {usage && f.name && <span className="text-[12px] text-zinc-400" data-testid={`skill-used-${f.name}`}>{usage.skills[f.name] ? `${usage.skills[f.name]!.count}회` : '사용 없음'}</span>}
            {f.issues.length > 0 && <span className="ml-auto text-[12px] text-amber-300">⚠ {f.issues.length}</span>}
          </button>
        ))}
        {inherited.length > 0 && (
          <>
            <div className="px-3 pt-3 text-[13px] text-zinc-400">전역 (읽기 · 내 하네스에서 편집)</div>
            {inherited.map((f) => (
              <button key={f.key} data-testid={`skill-${f.name}`} onClick={() => { setCreating(false); setSelected(f.key); setPhonePane('detail'); }}
                className={`w-full text-left px-3 py-2 rounded-md border font-mono text-[14px] ${selected === f.key && !creating ? 'bg-slate-800 border-blue-500 text-zinc-100' : 'border-transparent text-zinc-300 hover:bg-zinc-900'}`}>/{f.name}</button>
            ))}
          </>
        )}
        {(ownCommands.length > 0 || inheritedCommands.length > 0) && (
          <div className="px-3 pt-3 pb-1 border-t border-zinc-800 mt-3 space-y-0.5">
            <div className="text-[14px] font-semibold text-zinc-200">명령</div>
            <div className="text-[13px] text-zinc-400">commands 폴더의 .md 파일. 스킬의 예전 형식이며 /이름으로 똑같이 실행됩니다</div>
          </div>
        )}
        {ownCommands.length > 0 && <div className="px-3 text-[13px] text-zinc-400">{layer === 'project' ? '이 프로젝트' : '전역'}</div>}
        {ownCommands.map((f) => (
          <button key={f.key} data-testid={`command-${f.name}`} onClick={() => { setCreating(false); setSelected(f.key); setPhonePane('detail'); }} aria-pressed={selected === f.key && !creating}
            className={`w-full text-left px-3 py-2 rounded-md border flex items-center gap-2 ${selected === f.key && !creating ? 'bg-slate-800 border-blue-500' : 'border-transparent hover:bg-zinc-900'}`}>
            <span className="font-mono text-[14px] text-zinc-100 min-w-0 truncate">/{f.name}</span>
            <ScopeBadge scope={toScope(f.scope)} />
            {f.issues.length > 0 && <span className="ml-auto text-[12px] text-amber-300">⚠ {f.issues.length}</span>}
          </button>
        ))}
        {inheritedCommands.length > 0 && (
          <>
            <div className="px-3 pt-3 text-[13px] text-zinc-400">전역 (읽기 · 내 하네스에서 편집)</div>
            {inheritedCommands.map((f) => (
              <button key={f.key} data-testid={`command-${f.name}`} onClick={() => { setCreating(false); setSelected(f.key); setPhonePane('detail'); }}
                className={`w-full text-left px-3 py-2 rounded-md border font-mono text-[14px] ${selected === f.key && !creating ? 'bg-slate-800 border-blue-500 text-zinc-100' : 'border-transparent text-zinc-300 hover:bg-zinc-900'}`}>/{f.name}</button>
            ))}
          </>
        )}
      </section>
      <div className={`${phonePane === 'list' ? 'hidden' : 'flex'} md:block flex-col flex-1 min-w-0 min-h-0`}>
        <div className="md:hidden shrink-0 px-4 pt-3">
          <button onClick={() => setPhonePane('list')} className="btn btn-sm btn-ghost">← 목록</button>
        </div>
        <div className="flex-1 min-h-0 md:h-full">
        {creating
          ? <SkillEditor key="new" target={target} layer={layer} files={files} reload={reload} create onCreated={(k) => { setCreating(false); setSelected(k); }} />
          : selected
            ? <SkillEditor key={selected} target={target} layer={layer} files={files} reload={reload} fileKey={selected} readOnly={layer === 'project' && selected.startsWith('global:')} onCreated={setSelected} />
            : <div className="px-4 md:px-6 py-5 text-[14px] text-zinc-400">스킬을 고르거나 새로 만드세요.</div>}
        </div>
      </div>
    </div>
  );
}

function SkillEditor({ target, layer, files, reload, fileKey, create, readOnly, onCreated }: {
  target: Target; layer: 'project' | 'global'; files: FileList; reload(): void; fileKey?: string; create?: boolean; readOnly?: boolean; onCreated(k: string): void;
}) {
  const [file, setFile] = useState<FileView | null>(null);
  const [text, setText] = useState(create ? buildDoc({ name: '', description: '' }, '1. \n') : '');
  const [newName, setNewName] = useState('');
  const [tab, setTab] = useState<'form' | 'raw'>('form');
  const [issues, setIssues] = useState<FileView['issues']>([]);
  const [assistOpen, setAssistOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const { open, dialog } = useApply(target, files.runningTerminals);

  const load = () => {
    if (!fileKey) return;
    // A late response (e.g. StrictMode's second load) must not wipe what the user typed meanwhile
    const started = text;
    harnessApi.file(target, fileKey).then((f) => { setFile(f); setText((cur) => (cur === started ? f.text : cur)); setIssues(f.issues); }).catch((e) => setError(apiError(e).message));
  };
  useEffect(load, [fileKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const doc = useMemo(() => parseDoc(text), [text]);
  const isCommand = !create && [...files.project, ...files.global].find((f) => f.key === fileKey)?.kind === 'command';
  const build = (data: Record<string, unknown>, body: string) => buildDoc(data, body, { optionalFrontmatter: isCommand });
  const keyFor = (n: string) => (layer === 'project' ? `project:.claude/skills/${n}/SKILL.md` : `global:skills/${n}/SKILL.md`);
  const currentKey = create ? keyFor(newName) : fileKey!;
  const nameError = create && newName && !NAME.test(newName) ? '영문, 숫자, . _ - 만 쓸 수 있습니다' : create && newName && [...files.project, ...files.global].some((f) => f.key === keyFor(newName)) ? '같은 이름이 이미 있습니다' : null;
  const dirty = create ? true : !!file && text !== file.text;

  useEffect(() => {
    if (create && !NAME.test(newName)) return;
    const t = setTimeout(() => { harnessApi.validate(target, currentKey, text).then((r) => setIssues(r.issues)).catch(() => {}); }, 300);
    return () => clearTimeout(t);
  }, [text, currentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const setField = (k: string, v: unknown) => setText(build({ ...doc.data, [k]: v }, doc.body));
  const what = isCommand ? '명령' : '스킬';

  function save() {
    if (create) {
      if (!NAME.test(newName) || nameError) { setError('이름을 확인하세요'); return; }
      const t = buildDoc({ ...doc.data, name: newName }, doc.body);
      open({
        title: `새 스킬 /${newName}`, reason: '스킬 생성',
        files: [{ key: keyFor(newName), file: keyFor(newName).replace(/^[a-z]+:/, ''), scope: layer === 'global' ? 'global' : 'personal', before: '', after: t, text: t, expectedHash: EMPTY_HASH }],
        onDone: () => { reload(); onCreated(keyFor(newName)); },
      });
      return;
    }
    if (!file) return;
    open({
      title: `${file.key.replace(/^[a-z]+:/, "")} 저장`, reason: `${what} 수정`,
      files: [{ key: file.key, file: file.abs, scope: toScope(file.scope), before: file.text, after: text, text, expectedHash: file.hash }],
      onDone: () => { load(); reload(); },
    });
  }

  async function saveToLibrary() {
    if (!file?.name) return;
    try {
      await api('/api/library', { method: 'POST', body: JSON.stringify({ kind: 'skill', name: file.name, fromKey: file.key, ...target }) });
      setError(null);
      setSaved(`라이브러리에 /${file.name}을(를) 저장했습니다`);
    } catch (e) { setError(apiError(e).message); }
  }

  function remove() {
    if (!file) return;
    open({
      title: `/${file.name} ${what} 삭제`, reason: `${what} 삭제`, applyLabel: '삭제',
      files: [{ key: file.key, file: file.abs, scope: toScope(file.scope), before: file.text, after: '', text: null, expectedHash: file.hash }],
      onDone: () => reload(),
    });
  }

  return (
    <div className="flex flex-col lg:flex-row h-full min-h-0">
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto px-4 md:px-6 py-5 space-y-4">
        <SectionHeader title={create ? '새 스킬' : `/${file?.name ?? ''}`} sub={create ? '저장하면 .claude/skills/<이름>/SKILL.md가 생깁니다' : file?.abs}>
          {!readOnly && (
            <div role="tablist" className="segmented">
              <button role="tab" aria-selected={tab === 'form'} onClick={() => setTab('form')}>폼</button>
              <button role="tab" aria-selected={tab === 'raw'} onClick={() => setTab('raw')}>원문</button>
            </div>
          )}
          {!create && !readOnly && !isCommand && <Btn onClick={() => void saveToLibrary()}>라이브러리에 저장</Btn>}
          {!create && !readOnly && <Btn kind="danger" onClick={remove}>삭제</Btn>}
          {!readOnly && !assistOpen && <Btn onClick={() => setAssistOpen(true)}>Claude에게 수정 요청</Btn>}
          {!readOnly && <Btn kind="primary" disabled={!dirty} onClick={save}>{create ? '만들기' : '변경 확인'}</Btn>}
        </SectionHeader>
        {readOnly && <div className="px-3 py-2 rounded-lg bg-teal-950/50 border border-teal-900 text-[14px] text-teal-100">{isCommand ? '전역 명령입니다. 모든 프로젝트에서 /이름으로 쓸 수 있습니다. 내 하네스에서 편집하세요.' : '전역 스킬입니다. 같은 이름이면 전역 스킬이 프로젝트 스킬보다 우선합니다. 내 하네스에서 편집하세요.'}</div>}
        {error && <div role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</div>}
        {saved && <div role="status" className="px-3 py-2 rounded-lg bg-emerald-950 border border-emerald-800 text-[14px] text-emerald-100">{saved}</div>}
        {tab === 'form' && !doc.error && (
          <div className="space-y-4 max-w-[860px]">
            <label className="flex flex-col gap-1.5 text-[14px] text-zinc-300">이름 (명령어)
              {create
                ? <input aria-label="스킬 이름" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="deploy" className="field max-w-[320px] font-mono" />
                : <input aria-label="스킬 이름" value={file?.name ?? ''} readOnly className="field max-w-[320px] bg-zinc-900 border-zinc-800 font-mono text-zinc-400" />}
              {nameError && <span className="text-[13px] text-red-300">{nameError}</span>}
            </label>
            <label className="flex flex-col gap-1.5 text-[14px] text-zinc-300">설명 <span className="text-[13px] text-zinc-400">{isCommand ? '/ 메뉴에 보이는 설명입니다(선택)' : 'Claude가 이 스킬을 자동으로 쓸지 판단하는 문장입니다'}</span>
              <textarea aria-label="스킬 설명" readOnly={readOnly} rows={2} value={typeof doc.data['description'] === 'string' ? doc.data['description'] as string : ''} onChange={(e) => setField('description', e.target.value)} className="field resize-y" />
            </label>
            <label className="flex flex-col gap-1.5 text-[14px] text-zinc-300">{isCommand ? '내용 (실행할 프롬프트, $ARGUMENTS = 명령 뒤에 입력한 값)' : '절차 (본문)'}
              <textarea aria-label="스킬 절차" readOnly={readOnly} rows={12} value={doc.body} onChange={(e) => setText(build(doc.data, e.target.value))} className="field resize-y font-mono leading-[1.7]" />
            </label>
          </div>
        )}
        {(tab === 'raw' || doc.error) && <CodeArea label={`${what} 원문`} value={text} onChange={readOnly ? undefined : setText} readOnly={readOnly} issues={issues} minRows={20} />}
        <IssueList issues={issues} />
      </div>
      {assistOpen && !readOnly && (
        <div className="fixed inset-0 z-40 md:static md:z-auto h-dvh md:h-[55%] lg:h-auto w-full lg:w-[360px] shrink-0 min-h-0">
          <AssistPanel target={target} threadKey={`edit:${target.projectId ?? target.accountId ?? 'global'}:${currentKey || 'new-skill'}`} fileKey={create && !NAME.test(newName) ? keyFor('new-skill') : currentKey} draft={text}
            onDraft={(d) => setText(d)} onClose={() => setAssistOpen(false)} />
        </div>
      )}
      {dialog}
    </div>
  );
}

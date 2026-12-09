import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Account, Project } from '@ai-office/shared';
import { api } from '../api/client';
import {
  harnessApi, skillStoreApi, apiError,
  type Target, type FileSummary, type ImportPreviewItem, type SkillBundle, type StoreItem,
} from '../lib/harness';
import { useApply, toScope, type Writer } from './harness/common';

/**
 * 설정 > 스킬 옮기기.
 *  - 보관함: AI Office 저장소의 skill-store/ 폴더. 올리기·받기·삭제는 모두 diff 확인 후 파일을 쓴다.
 *    커밋·푸시한 보관함은 다른 PC에서 저장소를 받으면 그대로 따라온다.
 *  - 파일로 주고받기: 고른 스킬을 JSON 파일 하나로 내보내고 다른 PC에서 열어 가져온다.
 */

/** Where skills are read from / written to: 'global', 'acct:<id>' (an account's ~/.claude) or 'proj:<id>'. */
type Place = string;

function placeTarget(p: Place): { target: Target; layer: 'global' | 'project' } {
  if (p.startsWith('proj:')) return { target: { projectId: p.slice(5) }, layer: 'project' };
  if (p.startsWith('acct:')) return { target: { accountId: p.slice(5) }, layer: 'global' };
  return { target: {}, layer: 'global' };
}

function usePlaces() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    Promise.all([
      api<Account[]>('/api/accounts').then(setAccounts).catch(() => {}),
      api<Project[]>('/api/projects').then(setProjects).catch(() => {}),
    ]).finally(() => setLoaded(true));
  }, []);
  const def = accounts.find((a) => a.isDefault) ?? accounts[0];
  return { accounts, projects, loaded, defaultPlace: def ? `acct:${def.id}` : 'global' };
}
type Places = ReturnType<typeof usePlaces>;

function PlaceSelect({ value, onChange, accounts, projects, label, testId }: {
  value: Place; onChange(p: Place): void; accounts: Account[]; projects: Project[]; label: string; testId: string;
}) {
  return (
    <label className="flex items-center gap-2 text-[14px] text-zinc-400 min-w-0">
      {label}
      <select aria-label={label} data-testid={testId} value={value} onChange={(e) => onChange(e.target.value)} className="field min-w-0 max-w-[320px]">
        <optgroup label="내 하네스 (전역)">
          {accounts.length === 0 && <option value="global">전역 (~/.claude)</option>}
          {accounts.map((a) => <option key={a.id} value={`acct:${a.id}`}>전역 · {a.name}{a.isDefault ? ' (기본)' : ''}</option>)}
        </optgroup>
        {projects.length > 0 && (
          <optgroup label="프로젝트">
            {projects.map((p) => <option key={p.id} value={`proj:${p.id}`}>프로젝트 · {p.name}</option>)}
          </optgroup>
        )}
      </select>
    </label>
  );
}

const KIND_LABEL = { skill: '스킬', command: '명령' } as const;

function KindBadge({ kind }: { kind: 'skill' | 'command' }) {
  return <span className={`badge ${kind === 'skill' ? 'bg-sky-950 text-sky-200' : 'bg-zinc-800 text-zinc-300'}`}>{KIND_LABEL[kind]}</span>;
}

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes}B` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)}KB`;
}

/** The store writes through its own endpoint (same rules as the harness write). */
const storeWriter: Writer = (key, text, expectedHash, reason) => skillStoreApi.write(key, text, expectedHash, reason);

/** Path shown in diffs for a store key (global:skills/x/SKILL.md → skill-store/skills/x/SKILL.md) */
function storePath(key: string): string {
  return `skill-store/${key.slice(key.indexOf(':') + 1)}`;
}

export function SkillTransfer() {
  const places = usePlaces();
  const [sub, setSub] = useState<'store' | 'file'>('store');
  const [reload, setReload] = useState(0);
  const bump = useCallback(() => setReload((n) => n + 1), []);
  if (!places.loaded) return <div className="text-[14px] text-zinc-400">불러오는 중…</div>;
  return (
    <div className="max-w-[860px] space-y-8" data-testid="skill-transfer">
      <p className="text-[14px] text-zinc-400">
        스킬과 명령을 다른 PC로 옮깁니다. 프로젝트에 커밋된 스킬은 저장소를 받으면 함께 오므로 옮길 필요가 없습니다.
      </p>
      <div className="flex gap-2" role="group" aria-label="옮기는 방법">
        <SubButton active={sub === 'store'} onClick={() => setSub('store')} testId="sub-store">보관함 (git으로 공유)</SubButton>
        <SubButton active={sub === 'file'} onClick={() => setSub('file')} testId="sub-file">파일로 주고받기</SubButton>
      </div>
      {sub === 'store' ? (
        <>
          <StoreSection reloadKey={reload} onChanged={bump} />
          <UploadSection {...places} onChanged={bump} />
          <ImportSection {...places} fromStore reloadKey={reload} />
        </>
      ) : (
        <>
          <ExportSection {...places} />
          <ImportSection {...places} />
        </>
      )}
    </div>
  );
}

function SubButton({ active, onClick, children, testId }: { active: boolean; onClick(): void; children: React.ReactNode; testId: string }) {
  return (
    <button aria-pressed={active} data-testid={testId} onClick={onClick}
      className={`px-3 min-h-9 rounded-md text-[14px] ${active ? 'bg-zinc-700 text-zinc-100' : 'bg-zinc-800/60 text-zinc-300 hover:bg-zinc-800'}`}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Source list shared by "보관함에 올리기" and "파일로 내보내기"

function useSourcePick(defaultPlace: Place) {
  const [place, setPlace] = useState<Place>(defaultPlace);
  const [files, setFiles] = useState<FileSummary[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const { target, layer } = placeTarget(place);
    setFiles(null); setPicked(new Set()); setError(null);
    harnessApi.files(target)
      .then((l) => setFiles((layer === 'project' ? l.project : l.global).filter((f) => f.exists && (f.kind === 'skill' || f.kind === 'command'))))
      .catch((e) => setError(apiError(e).message));
  }, [place]);

  const toggle = (key: string) => setPicked((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  return { place, setPlace, files, picked, setPicked, toggle, error, setError };
}

function PickList({ pick, testId }: { pick: ReturnType<typeof useSourcePick>; testId: string }) {
  const { files, picked, setPicked, toggle, error } = pick;
  const allPicked = !!files && files.length > 0 && files.every((f) => picked.has(f.key));
  return (
    <div className="border border-zinc-800 rounded-lg">
      {files && files.length > 0 && (
        <label className="flex items-center gap-2 px-3 py-2 border-b border-zinc-800 text-[14px] text-zinc-400">
          <input type="checkbox" aria-label="전체 선택" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(files.map((f) => f.key)))} />
          전체 선택 <span className="ml-auto">{picked.size}/{files.length}개 선택</span>
        </label>
      )}
      <ul className="max-h-[360px] overflow-y-auto">
        {files?.map((f) => (
          <li key={f.key}>
            <label className="flex items-center gap-2 px-3 py-2 text-[14px] hover:bg-zinc-800/50" data-testid={testId}>
              <input type="checkbox" checked={picked.has(f.key)} onChange={() => toggle(f.key)} aria-label={`${f.name} 선택`} />
              <KindBadge kind={f.kind === 'skill' ? 'skill' : 'command'} />
              <span className="text-zinc-100 truncate">{f.name}</span>
              <span className="hidden md:inline ml-auto text-zinc-500 font-mono text-[13px] truncate min-w-0">{f.rel}</span>
            </label>
          </li>
        ))}
        {files && files.length === 0 && <li className="px-3 py-3 text-[14px] text-zinc-400">여기에는 스킬이나 명령이 없습니다</li>}
        {!files && !error && <li className="px-3 py-3 text-[14px] text-zinc-400">불러오는 중…</li>}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 보관함: list + delete

function StoreSection({ reloadKey, onChanged }: { reloadKey: number; onChanged(): void }) {
  const [store, setStore] = useState<{ dir: string; items: StoreItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { open, dialog } = useApply({}, 0, storeWriter);

  useEffect(() => {
    skillStoreApi.list().then((s) => { setStore(s); setError(null); }).catch((e) => setError(apiError(e).message));
  }, [reloadKey]);

  async function askDelete(item: StoreItem) {
    setError(null); setDone(null);
    try {
      const b = await skillStoreApi.bundle([item.id]);
      const texts = new Map((b.items[0]?.files ?? []).map((f) => [f.path, f.text]));
      // sub-files first, SKILL.md last (an emptied skill folder is removed with the last file)
      const ordered = [...item.files].sort((a, c) => Number(a.path === 'SKILL.md') - Number(c.path === 'SKILL.md'));
      open({
        title: `보관함에서 삭제 · ${item.name}`,
        reason: `스킬 보관함에서 삭제 (${item.name})`,
        source: 'store',
        applyLabel: '삭제',
        applyNote: '보관함 폴더의 파일만 지웁니다. 이미 가져다 쓰는 스킬과 다른 PC의 보관함은 그대로입니다. 지운 내용은 백업돼 변경 이력에 남습니다.',
        files: ordered.map((f) => ({ file: storePath(f.key), key: f.key, scope: 'team' as const, before: texts.get(f.path) ?? '', after: '', text: null, expectedHash: f.hash })),
        onDone: () => { setDone(`${item.name}을(를) 보관함에서 지웠습니다. 커밋·푸시하면 다른 PC의 보관함에서도 사라집니다.`); onChanged(); },
      });
    } catch (e) {
      setError(apiError(e).message);
    }
  }

  return (
    <section className="space-y-3" data-testid="skill-store">
      <div className="flex items-center gap-x-4 gap-y-1 flex-wrap">
        <h2 className="text-[17px] font-semibold text-zinc-200">보관함</h2>
        {store && <span className="text-[13px] text-zinc-500 font-mono break-all min-w-0" data-testid="store-dir">{store.dir}</span>}
      </div>
      <p className="text-[14px] text-zinc-400">
        이 폴더는 AI Office 저장소 안에 있습니다. 올린 뒤 <b className="text-zinc-300">커밋·푸시</b>하면 다른 PC에서 저장소를 받아 아래 &quot;보관함에서 받기&quot;로 가져올 수 있습니다.
      </p>
      <div className="border border-zinc-800 rounded-lg">
        <ul className="max-h-[320px] overflow-y-auto divide-y divide-zinc-800/60">
          {store?.items.map((i) => (
            <li key={i.id} className="flex items-center gap-2 px-3 py-2 text-[14px]" data-testid="store-item">
              <KindBadge kind={i.kind} />
              <span className="text-zinc-100 truncate">{i.name}</span>
              <span className="text-zinc-500 text-[13px] whitespace-nowrap">파일 {i.files.length}개 · {kb(i.bytes)}</span>
              <button className="btn btn-danger ml-auto" onClick={() => void askDelete(i)} aria-label={`${i.name} 삭제`} data-testid="store-delete">삭제</button>
            </li>
          ))}
          {store && store.items.length === 0 && <li className="px-3 py-3 text-[14px] text-zinc-400" data-testid="store-empty">보관함이 비어 있습니다. 아래에서 스킬을 올려 보세요.</li>}
          {!store && !error && <li className="px-3 py-3 text-[14px] text-zinc-400">불러오는 중…</li>}
        </ul>
      </div>
      {error && <p className="text-[14px] text-red-400" role="alert">{error}</p>}
      {done && <p className="text-[14px] text-emerald-400" data-testid="store-done">{done}</p>}
      {dialog}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 보관함에 올리기

function UploadSection({ accounts, projects, defaultPlace, onChanged }: Places & { onChanged(): void }) {
  const pick = useSourcePick(defaultPlace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; skipped: SkillBundle['skipped'] } | null>(null);
  const { open, dialog } = useApply({}, 0, storeWriter);

  async function run() {
    if (!pick.files) return;
    setBusy(true); setError(null); setNote(null);
    try {
      const keys = pick.files.filter((f) => pick.picked.has(f.key)).map((f) => f.key);
      const r = await skillStoreApi.uploadPreview(placeTarget(pick.place).target, keys);
      const bad = r.items.filter((i) => i.status === 'invalid');
      if (bad.length > 0) setError(bad.map((i) => `${i.name}: ${i.error}`).join(' / '));
      const todo = r.items.filter((i) => i.status === 'new' || i.status === 'changed');
      if (todo.length === 0) {
        if (bad.length === 0) setNote({ text: '고른 항목이 이미 보관함과 같습니다.', skipped: r.skipped });
        return;
      }
      open({
        title: `보관함에 올리기 · ${todo.length}개 항목`,
        reason: '스킬 보관함에 올리기',
        source: 'store',
        applyLabel: '올리기',
        applyNote: 'skill-store/ 폴더에 파일로 저장됩니다. 커밋·푸시해야 다른 PC에서 받을 수 있습니다.',
        files: todo.flatMap((i) => i.files.filter((f) => f.status !== 'same').map((f) => ({
          file: storePath(f.key), key: f.key, scope: 'team' as const, before: f.before, after: f.after, text: f.after, expectedHash: f.expectedHash,
        }))),
        onDone: (changes) => {
          setNote({ text: `${todo.length}개 항목을 보관함에 올렸습니다(파일 ${changes.length}개). 커밋·푸시하면 다른 PC에서 받을 수 있습니다.`, skipped: r.skipped });
          pick.setPicked(new Set());
          onChanged();
        },
      });
    } catch (e) {
      setError(apiError(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3" data-testid="store-upload">
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
        <h2 className="text-[17px] font-semibold text-zinc-200 flex-1">보관함에 올리기</h2>
        <PlaceSelect label="원본" testId="upload-place" value={pick.place} onChange={pick.setPlace} accounts={accounts} projects={projects} />
      </div>
      <PickList pick={pick} testId="upload-item" />
      <div className="flex items-center gap-3 flex-wrap">
        <button className="btn btn-primary" disabled={busy || pick.picked.size === 0} onClick={() => void run()} data-testid="upload-run">
          {busy ? '확인하는 중…' : `선택한 ${pick.picked.size}개 올리기`}
        </button>
        <span className="text-[13px] text-zinc-500">스킬은 폴더 안의 텍스트 파일(참고 문서·스크립트)까지 함께 올립니다. 이미 있는 항목은 diff를 확인한 뒤 덮어씁니다.</span>
      </div>
      {(error || pick.error) && <p className="text-[14px] text-red-400" role="alert">{error ?? pick.error}</p>}
      {note && (
        <div className="text-[14px] space-y-1" data-testid="upload-done">
          <p className="text-emerald-400">{note.text}</p>
          {note.skipped.length > 0 && (
            <details>
              <summary className="cursor-pointer text-amber-300">담지 못한 파일 {note.skipped.length}개</summary>
              <ul className="mt-1 ml-4 list-disc text-zinc-400">
                {note.skipped.map((s) => <li key={`${s.name}/${s.path}`}>{s.name}/{s.path} · {s.reason}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
      {dialog}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 파일로 내보내기

function ExportSection({ accounts, projects, defaultPlace }: Places) {
  const pick = useSourcePick(defaultPlace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ items: number; files: number; skipped: SkillBundle['skipped']; name: string } | null>(null);

  useEffect(() => { setError(null); setDone(null); }, [pick.place]);

  async function run() {
    if (!pick.files) return;
    setBusy(true); setError(null); setDone(null);
    try {
      const keys = pick.files.filter((f) => pick.picked.has(f.key)).map((f) => f.key);
      const bundle = await harnessApi.exportSkills(placeTarget(pick.place).target, keys);
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
      const name = `ai-office-skills-${stamp}.json`;
      const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDone({ items: bundle.items.length, files: bundle.items.reduce((n, i) => n + i.files.length, 0), skipped: bundle.skipped, name });
    } catch (e) {
      setError(apiError(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3" data-testid="skill-export">
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
        <h2 className="text-[17px] font-semibold text-zinc-200 flex-1">파일로 내보내기</h2>
        <PlaceSelect label="원본" testId="export-place" value={pick.place} onChange={pick.setPlace} accounts={accounts} projects={projects} />
      </div>
      <PickList pick={pick} testId="export-item" />
      <div className="flex items-center gap-3 flex-wrap">
        <button className="btn btn-primary" disabled={busy || pick.picked.size === 0} onClick={() => void run()} data-testid="export-run">
          {busy ? '내보내는 중…' : `선택한 ${pick.picked.size}개 파일로 내보내기`}
        </button>
        <span className="text-[13px] text-zinc-500">스킬은 폴더 안의 텍스트 파일(참고 문서·스크립트)까지 함께 담습니다.</span>
      </div>
      {(error || pick.error) && <p className="text-[14px] text-red-400" role="alert">{error ?? pick.error}</p>}
      {done && (
        <div className="text-[14px] text-zinc-300 space-y-1" data-testid="export-done">
          <p className="text-emerald-400">{done.items}개 항목(파일 {done.files}개)을 <code className="font-mono">{done.name}</code>로 저장했습니다.</p>
          {done.skipped.length > 0 && (
            <details>
              <summary className="cursor-pointer text-amber-300">담지 못한 파일 {done.skipped.length}개</summary>
              <ul className="mt-1 ml-4 list-disc text-zinc-400">
                {done.skipped.map((s) => <li key={`${s.name}/${s.path}`}>{s.name}/{s.path} · {s.reason}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 가져오기: from a file, or from the store ("보관함에서 받기")

const STATUS: Record<ImportPreviewItem['status'], { label: string; cls: string }> = {
  new: { label: '새로 추가', cls: 'bg-emerald-950 text-emerald-200' },
  changed: { label: '내용 다름', cls: 'bg-amber-950 text-amber-200' },
  same: { label: '이미 같음', cls: 'bg-zinc-800 text-zinc-400' },
  invalid: { label: '가져올 수 없음', cls: 'bg-red-950 text-red-200' },
};

function itemId(i: ImportPreviewItem): string { return `${i.kind}:${i.files[0]?.path ?? i.name}:${i.name}`; }

function ImportSection({ accounts, projects, defaultPlace, fromStore = false, reloadKey = 0 }: Places & { fromStore?: boolean; reloadKey?: number }) {
  const [place, setPlace] = useState<Place>(defaultPlace);
  const [bundle, setBundle] = useState<{ name: string; data: unknown } | null>(null);
  const [items, setItems] = useState<ImportPreviewItem[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { target, layer } = useMemo(() => placeTarget(place), [place]);
  const { open, dialog } = useApply(target, 0);

  const preview = useCallback(async (data: unknown, keepPicked = false) => {
    setError(null);
    try {
      const r = await harnessApi.importPreview(target, layer, data);
      setItems(r.items);
      if (!keepPicked) setPicked(new Set(r.items.filter((i) => i.status === 'new').map(itemId)));
    } catch (e) {
      setItems(null);
      setError(apiError(e).message);
    }
  }, [target, layer]);

  // Store mode: read the whole store (again whenever it changed)
  useEffect(() => {
    if (!fromStore) return;
    skillStoreApi.bundle().then((b) => setBundle({ name: '보관함', data: b })).catch((e) => setError(apiError(e).message));
  }, [fromStore, reloadKey]);

  useEffect(() => { if (bundle) { void preview(bundle.data); } }, [bundle, preview]);
  useEffect(() => { setDone(null); }, [place]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setDone(null); setItems(null);
    try {
      setBundle({ name: file.name, data: JSON.parse(await file.text()) as unknown });
    } catch {
      setBundle(null);
      setError('JSON 파일이 아닙니다. 내보내기로 만든 파일을 고르세요.');
    }
    if (inputRef.current) inputRef.current.value = '';
  }

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectable = (i: ImportPreviewItem) => i.status === 'new' || i.status === 'changed';
  const chosen = (items ?? []).filter((i) => selectable(i) && picked.has(itemId(i)));

  function run() {
    if (!bundle || chosen.length === 0) return;
    const files = chosen.flatMap((i) => i.files.filter((f) => f.status !== 'same').map((f) => ({
      file: f.key, key: f.key, scope: toScope(i.scope), before: f.before, after: f.after, text: f.after, expectedHash: f.expectedHash,
    })));
    open({
      title: `${fromStore ? '보관함에서 받기' : '스킬 가져오기'} · ${chosen.length}개 항목`,
      reason: `스킬 가져오기 (${bundle.name})`,
      source: 'import',
      applyLabel: '가져오기',
      files,
      onDone: (changes) => {
        setDone(`${chosen.length}개 항목을 가져왔습니다(파일 ${changes.length}개). 변경 이력에서 되돌릴 수 있습니다.`);
        void preview(bundle.data);
      },
    });
  }

  return (
    <section className="space-y-3" data-testid={fromStore ? 'store-receive' : 'skill-import'}>
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
        <h2 className="text-[17px] font-semibold text-zinc-200 flex-1">{fromStore ? '보관함에서 받기' : '파일에서 가져오기'}</h2>
        <PlaceSelect label="넣을 곳" testId="import-place" value={place} onChange={setPlace} accounts={accounts} projects={projects} />
      </div>
      {!fromStore && (
        <div className="flex items-center gap-3 flex-wrap">
          <input ref={inputRef} type="file" accept=".json,application/json" className="hidden" data-testid="import-file" onChange={(e) => void onFile(e.target.files?.[0])} />
          <button className="btn bg-zinc-700 hover:bg-zinc-600 text-zinc-100" onClick={() => inputRef.current?.click()}>스킬 파일 열기</button>
          <span className="text-[14px] text-zinc-400 truncate min-w-0">{bundle ? bundle.name : '내보내기로 만든 .json 파일'}</span>
        </div>
      )}
      {error && <p className="text-[14px] text-red-400" role="alert">{error}</p>}
      {items && (
        <div className="border border-zinc-800 rounded-lg">
          <ul className="max-h-[420px] overflow-y-auto divide-y divide-zinc-800/60">
            {items.map((i) => {
              const id = itemId(i);
              const st = STATUS[i.status];
              return (
                <li key={id} className="px-3 py-2 text-[14px]" data-testid="import-item">
                  <label className={`flex items-center gap-2 ${selectable(i) ? '' : 'opacity-70'}`}>
                    <input type="checkbox" disabled={!selectable(i)} checked={selectable(i) && picked.has(id)} onChange={() => toggle(id)} aria-label={`${i.name} 선택`} />
                    <KindBadge kind={i.kind} />
                    <span className="text-zinc-100 truncate">{i.name}</span>
                    <span className={`badge ${st.cls}`} data-testid="import-status">{st.label}</span>
                    {i.kind === 'skill' && i.files.length > 1 && <span className="text-zinc-500 text-[13px]">파일 {i.files.length}개</span>}
                  </label>
                  {i.error && <p className="ml-6 mt-1 text-[13px] text-red-400">{i.error}</p>}
                  {i.status === 'changed' && (
                    <p className="ml-6 mt-1 text-[13px] text-amber-300/90">
                      이 PC에 같은 이름이 있고 내용이 다릅니다. 고르면 diff를 확인한 뒤 바꿉니다
                      ({i.files.filter((f) => f.status === 'changed').map((f) => f.path).join(', ')}).
                    </p>
                  )}
                  {i.extraFiles.length > 0 && i.status !== 'invalid' && (
                    <p className="ml-6 mt-1 text-[13px] text-zinc-500">이 PC에만 있는 파일 {i.extraFiles.length}개는 그대로 둡니다.</p>
                  )}
                </li>
              );
            })}
            {items.length === 0 && <li className="px-3 py-3 text-[14px] text-zinc-400" data-testid="import-empty">{fromStore ? '보관함이 비어 있습니다' : '파일에 항목이 없습니다'}</li>}
          </ul>
        </div>
      )}
      {items && items.length > 0 && (
        <button className="btn btn-primary" disabled={chosen.length === 0} onClick={run} data-testid="import-run">
          선택한 {chosen.length}개 가져오기
        </button>
      )}
      {done && <p className="text-[14px] text-emerald-400" data-testid="import-done">{done}</p>}
      {dialog}
    </section>
  );
}

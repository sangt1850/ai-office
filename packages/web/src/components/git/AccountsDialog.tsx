import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { Dialog, btnPlain, btnPrimary, errText, inputCls, post } from './common';
import type { GitAccount, GitDiscovery, RepoState } from './types';

const EMPTY = { label: '', host: '', username: '', name: '', email: '', sshKey: '', token: '' };
type Draft = typeof EMPTY & { id?: string };

/** Server address out of whatever the user pasted: https URL, git@host:path, or just the host. */
function parseHost(input: string): string {
  const s = input.trim();
  if (!s) return '';
  const scp = /^[\w.-]+@([\w.-]+):/.exec(s);
  if (scp && !s.includes('://')) return scp[1]!.toLowerCase();
  try { return new URL(s.includes('://') ? s : `https://${s}`).host.toLowerCase(); } catch { return ''; }
}

function isSshUrl(url: string | undefined): boolean {
  return !!url && (/^[\w.-]+@[\w.-]+:/.test(url) || url.startsWith('ssh://'));
}

/** Where the user creates a token for this host (only for hosts we can name). */
function tokenPage(host: string): string | null {
  if (host === 'github.com') return 'https://github.com/settings/tokens';
  if (host === 'gitlab.com' || host.includes('gitlab')) return `https://${host}/-/user_settings/personal_access_tokens`;
  return null;
}

function providerLabel(host: string): string {
  if (host === 'github.com') return 'GitHub';
  if (host.includes('gitlab')) return 'GitLab';
  return host || 'Git';
}

/**
 * Git accounts like IntelliJ's: who you commit as and how a host logs you in, applied per repository.
 * A project can hold one repository or several (be / fe / mobile), each with its own account.
 */
export function AccountsDialog({ repos, repo, onClose, onChanged }: { repos: RepoState[]; repo: RepoState; onClose: () => void; onChanged: (repos: RepoState[]) => void }) {
  const [accounts, setAccounts] = useState<GitAccount[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [url, setUrl] = useState('');
  const [found, setFound] = useState<GitDiscovery | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set([repo.path]));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setAccounts((await api<{ accounts: GitAccount[] }>('/api/ops/git/accounts')).accounts); } catch (e) { setMsg({ ok: false, text: errText(e) }); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: errText(e) }); }
    finally { setBusy(false); }
  };

  const save = () => run(async () => {
    if (!draft) return;
    const { id, token, ...body } = draft;
    // label is optional in the form: "GitHub · kim" style name when left empty
    const label = body.label.trim() || `${providerLabel(body.host.trim().toLowerCase())} · ${body.username.trim() || body.email.trim()}`;
    const payload = { ...body, label, name: body.name.trim() || body.username.trim(), ...(token ? { token } : {}) };
    if (id) await api(`/api/ops/git/accounts/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await post('/api/ops/git/accounts', payload);
    setDraft(null);
    await load();
  }, '계정을 저장했습니다');

  const remove = (a: GitAccount) => {
    if (!window.confirm(`계정 "${a.label}"을(를) 목록에서 지울까요?\n(저장소의 git 설정에는 그대로 남습니다)`)) return Promise.resolve();
    const forget = a.host && a.username && window.confirm('저장된 로그인 정보(토큰)도 자격 증명 저장소에서 지울까요?');
    return run(async () => { await api(`/api/ops/git/accounts/${a.id}?forget=${forget ? 1 : 0}`, { method: 'DELETE' }); await load(); }, '계정을 지웠습니다');
  };

  const apply = (a: GitAccount) => run(async () => {
    const r = await post<{ repos: RepoState[] }>(`/api/ops/git/accounts/${a.id}/apply`, { paths: [...picked] });
    onChanged(r.repos.filter((x) => x.projectId === repo.projectId));
  }, `"${a.label}" 계정을 ${picked.size}개 저장소에 적용했습니다`);

  const clear = () => run(async () => {
    const r = await post<{ repos: RepoState[] }>('/api/ops/git/accounts/clear', { paths: [...picked] });
    onChanged(r.repos.filter((x) => x.projectId === repo.projectId));
  }, '선택한 저장소의 계정 설정을 지웠습니다 (전역 설정으로 돌아갑니다)');

  const test = (remote?: string) => run(async () => {
    const r = await post<{ remote: string; heads: number }>('/api/ops/git/test-remote', { path: repo.path, remote });
    setMsg({ ok: true, text: `${r.remote} 연결 성공 (브랜치 ${r.heads}개)` });
  }, '연결 성공');

  const toggle = (p: string) => setPicked((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  const set = (k: keyof Draft, v: string) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  /** New account form, pre-filled from what this repository already uses (author and remote host). */
  const startNew = () => {
    const u = repo.remote?.url ?? '';
    setUrl(u);
    setDraft({ ...EMPTY, name: repo.identity.name ?? '', email: repo.identity.email ?? '', host: parseHost(u) || (repo.remote?.host ?? '') });
  };
  const find = () => run(async () => { setFound(await api<GitDiscovery>('/api/ops/git/accounts/discover')); }, '이 PC의 로그인 정보를 찾았습니다');
  /** Start a form from a login the terminal already uses: no token needed, git keeps using the saved one. */
  const fromLogin = (l: GitDiscovery['logins'][number]) => {
    setUrl(`${l.protocol}://${l.host}`);
    setDraft({ ...EMPTY, host: l.host, username: l.username, name: found?.identity?.name || l.username, email: found?.identity?.email ?? repo.identity.email ?? '' });
  };
  const fromSshKey = (key: string) => {
    const h = repo.remote?.host ?? parseHost(repo.remote?.url ?? '');
    setUrl(repo.remote?.url ?? h);
    setDraft({ ...EMPTY, host: h, sshKey: key, name: found?.identity?.name || repo.identity.name || '', email: found?.identity?.email ?? repo.identity.email ?? '' });
  };
  const openEdit = (a: GitAccount) => { setUrl(a.host); setDraft({ ...a, token: '' }); };
  const changeUrl = (v: string) => { setUrl(v); setDraft((d) => (d ? { ...d, host: parseHost(v) } : d)); };
  const needEmail = !draft?.id && !repo.identity.email;
  const sshRemote = isSshUrl(repo.remote?.url);
  const host = draft?.host.trim().toLowerCase() ?? '';
  const tokenUrl = tokenPage(host);

  return (
    <Dialog title="Git 계정" onClose={onClose} testId="accounts-dialog" width="max-w-4xl">
      <div className="flex-1 overflow-auto p-4 md:p-6 flex flex-col gap-6 text-[14px]">
        <section>
          <div className="font-medium text-zinc-400 mb-2">적용할 저장소 <span className="font-normal text-zinc-500">(체크한 저장소에 아래 계정을 적용합니다)</span></div>
          <div className="flex flex-col gap-1">
            {repos.map((r) => (
              <label key={r.path} className="flex items-center gap-2 px-2.5 py-1.5 rounded-md hover:bg-zinc-900" data-testid="account-repo">
                <input type="checkbox" checked={picked.has(r.path)} onChange={() => toggle(r.path)} />
                <span className="text-zinc-100 w-28 shrink-0 truncate">{r.rel || '(루트)'}</span>
                <span className="text-zinc-400 truncate min-w-0">
                  {r.identity.name ? `${r.identity.name} <${r.identity.email ?? '?'}>` : '작성자 미설정'} · {r.identity.scope === 'local' ? '이 저장소 설정' : r.identity.scope ? `${r.identity.scope === 'global' ? '전역' : r.identity.scope} 설정` : '-'}
                </span>
                <span className="hidden md:inline ml-auto text-zinc-400 truncate max-w-[40%]">{r.remote ? `${r.remote.name}: ${r.remote.url}` : '원격 없음'}</span>
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={btnPlain} onClick={() => setPicked(new Set(repos.map((r) => r.path)))}>프로젝트 전체 선택</button>
            <button className={btnPlain} disabled={busy || picked.size === 0} onClick={() => void clear()}>선택 저장소 계정 설정 지우기</button>
            <button className={btnPlain} disabled={busy || !repo.remote} onClick={() => void test(repo.remote?.name)} title="현재 저장소의 원격에 로그인되는지 확인합니다">연결 테스트 ({repo.rel || '루트'})</button>
          </div>
        </section>

        <section>
          <div className="flex flex-wrap md:flex-nowrap items-center gap-2 mb-2">
            <span className="font-medium text-zinc-400">등록한 계정</span>
            <button className={`${btnPlain} ml-auto`} data-testid="account-find" disabled={busy} onClick={() => void find()} title="이 PC의 터미널이 이미 쓰는 git 로그인(호스트·아이디만)과 ssh 키를 찾습니다">이 PC에서 찾기</button>
            <button className={btnPlain} data-testid="account-add" onClick={startNew}>＋ 계정 추가</button>
          </div>
          {found && (
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 mb-3 flex flex-col gap-2" data-testid="account-found">
              <div className="text-zinc-400 text-[13px] leading-relaxed">
                이 PC에서 찾은 로그인 (호스트와 아이디만 읽었고 토큰은 읽지 않았습니다). 눌러서 추가하면 토큰 없이도 터미널과 같은 로그인이 그대로 쓰입니다.
                {found.identity ? ` 커밋 작성자: ${found.identity.name} <${found.identity.email}>` : ' 전역 커밋 작성자가 설정돼 있지 않습니다.'}
              </div>
              {found.logins.length === 0 && found.sshKeys.length === 0 && <div className="text-zinc-400">찾은 로그인이 없습니다. 아래 "＋ 계정 추가"로 직접 등록하세요.</div>}
              {found.logins.map((l) => (
                <div key={`${l.host}/${l.username}`} className="flex flex-wrap md:flex-nowrap items-center gap-2" data-testid="found-login">
                  <span className="text-zinc-100">{providerLabel(l.host)} · {l.username}</span>
                  <span className="text-zinc-400 text-[13px]">{l.host}</span>
                  <button className={`${btnPlain} btn-sm ml-auto`} disabled={l.registered} onClick={() => fromLogin(l)}>{l.registered ? '등록됨' : '이 계정으로 추가'}</button>
                </div>
              ))}
              {found.sshKeys.map((k) => (
                <div key={k} className="flex items-center gap-2 min-w-0" data-testid="found-ssh">
                  <span className="text-zinc-100">ssh 키</span>
                  <span className="text-zinc-400 text-[13px] truncate min-w-0">{k}</span>
                  <button className={`${btnPlain} btn-sm ml-auto`} onClick={() => fromSshKey(k)}>이 키로 추가</button>
                </div>
              ))}
            </div>
          )}
          {accounts && accounts.length === 0 && !draft && <div className="text-zinc-400 py-3">등록한 계정이 없습니다. 계정을 추가하면 저장소마다 커밋 작성자와 로그인을 정해 줄 수 있습니다.</div>}
          {accounts?.map((a) => (
            <div key={a.id} className="flex flex-wrap md:flex-nowrap items-center gap-3 px-4 py-3 rounded-lg border border-zinc-800 mb-2" data-testid="account-row">
              <div className="min-w-0">
                <div className="text-zinc-100">{a.label}</div>
                <div className="text-zinc-400 text-[13px] truncate mt-0.5">{a.name} &lt;{a.email}&gt;{a.host ? ` · ${a.username || '(계정 없음)'}@${a.host}` : ''}{a.sshKey ? ' · ssh 키' : ''}</div>
              </div>
              <div className="ml-auto flex flex-wrap md:flex-nowrap gap-2 shrink-0">
                <button className={btnPrimary} disabled={busy || picked.size === 0} onClick={() => void apply(a)}>선택한 저장소에 적용</button>
                <button className={btnPlain} onClick={() => openEdit(a)}>수정</button>
                <button className={btnPlain} onClick={() => void remove(a)}>삭제</button>
              </div>
            </div>
          ))}
        </section>

        {draft && (
          <section className="rounded-lg border border-zinc-700 p-4 flex flex-col gap-3" data-testid="account-form">
            <div className="text-[15px] font-semibold text-zinc-300">{draft.id ? '계정 수정' : '새 계정'}</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="저장소 주소 (URL)">
                <input aria-label="저장소 주소" value={url} onChange={(e) => changeUrl(e.target.value)} className={inputCls} placeholder="https://github.com/내계정/저장소 (서버 주소만 써도 됩니다)" />
              </Field>
              <Field label="계정명 (아이디)"><input aria-label="로그인 계정" value={draft.username} onChange={(e) => set('username', e.target.value)} className={inputCls} /></Field>
              {sshRemote ? (
                <div className="text-[13px] text-zinc-400 self-end pb-2">이 저장소는 ssh 주소라 토큰은 필요 없습니다.</div>
              ) : (
                <Field label={draft.id ? '토큰 (비워 두면 그대로)' : '토큰'}>
                  <input aria-label="토큰" type="password" autoComplete="new-password" value={draft.token} onChange={(e) => set('token', e.target.value)} className={inputCls} />
                </Field>
              )}
              {needEmail && (
                <Field label="커밋 이메일 (이 PC에 설정된 이메일이 없어 필요합니다)">
                  <input aria-label="작성자 이메일" value={draft.email} onChange={(e) => set('email', e.target.value)} className={inputCls} />
                </Field>
              )}
            </div>
            <p className="text-[13px] text-zinc-400 leading-relaxed">
              {host ? <>서버: <span className="text-zinc-300">{providerLabel(host)} ({host})</span>. </> : null}
              {!sshRemote && <>터미널에서 이미 push가 되던 계정이면 토큰은 비워 두세요. 토큰은 앱이 아니라 자격 증명 저장소에만 저장됩니다.</>}
              {!sshRemote && tokenUrl && <> <a href={tokenUrl} target="_blank" rel="noreferrer" className="text-violet-300 hover:underline">토큰 만드는 곳 열기</a></>}
            </p>
            <details className="text-[13px]" open={!!draft.sshKey}>
              <summary className="cursor-pointer text-zinc-400">고급: 커밋 작성자, 계정 이름, ssh 키</summary>
              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                <Field label="호스트 (URL에서 자동으로 채워짐)"><input aria-label="호스트" value={draft.host} onChange={(e) => { set('host', e.target.value); setUrl(e.target.value); }} className={inputCls} placeholder="github.com" /></Field>
                <Field label="계정 이름 (목록에 보이는 이름, 비우면 자동)"><input aria-label="계정 이름" value={draft.label} onChange={(e) => set('label', e.target.value)} className={inputCls} placeholder="예: 회사 GitLab" /></Field>
                <Field label="커밋 작성자 이름 (비우면 계정명)"><input aria-label="작성자 이름" value={draft.name} onChange={(e) => set('name', e.target.value)} className={inputCls} /></Field>
                {!needEmail && <Field label="커밋 작성자 이메일"><input aria-label="작성자 이메일" value={draft.email} onChange={(e) => set('email', e.target.value)} className={inputCls} /></Field>}
                <Field label="ssh 개인키 경로 (ssh 원격 시, 선택)"><input aria-label="ssh 키 경로" value={draft.sshKey} onChange={(e) => set('sshKey', e.target.value)} className={inputCls} placeholder="C:/Users/me/.ssh/id_ed25519" /></Field>
              </div>
            </details>
            <div className="flex gap-2 pt-1">
              <button className={btnPrimary} disabled={busy} onClick={() => void save()}>저장</button>
              <button className={btnPlain} onClick={() => setDraft(null)}>취소</button>
            </div>
          </section>
        )}
        {msg && <div className={msg.ok ? 'text-emerald-300' : 'text-red-300'} role="status">{msg.text}</div>}
      </div>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1.5"><span className="text-zinc-400 text-[13px] font-medium">{label}</span>{children}</label>;
}

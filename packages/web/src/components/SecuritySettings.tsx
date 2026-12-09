import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { apiError } from '../lib/harness';
import { AUTH_EVENT_LABEL, useAuthStore, type AuthSettingsResponse } from '../lib/auth';
import { relativeTime, sqliteTime } from '../lib/format';

const input = 'field w-full';
const btn = 'btn';

export function SecuritySettings() {
  const [data, setData] = useState<AuthSettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const reloadStatus = useAuthStore((s) => s.load);

  async function refresh() {
    try { setData(await api<AuthSettingsResponse>('/api/auth/settings')); setError(null); }
    catch (e) { setError(apiError(e).message); }
  }
  useEffect(() => { void refresh(); }, []);

  function done(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3000);
    void refresh();
    void reloadStatus();
  }

  async function call(path: string, method: string, body?: unknown, msg = '저장됨') {
    setError(null);
    try {
      await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      done(msg);
      return true;
    } catch (e) {
      setError(apiError(e).message);
      return false;
    }
  }

  if (!data) return <div className="text-[14px] text-zinc-400">{error ?? '불러오는 중…'}</div>;

  return (
    <div className="max-w-[720px] space-y-8" data-testid="security-settings">
      {error && <p role="alert" className="px-3 py-2 rounded-md bg-red-950 border border-red-800 text-[14px] text-red-200">{error}</p>}
      {notice && <p className="px-3 py-2 rounded-md bg-emerald-950/50 border border-emerald-900 text-[14px] text-emerald-200">{notice}</p>}

      <ModeSection data={data} onToggle={(remote) => void call('/api/auth/mode', 'POST', { remote }, remote ? '원격 허용으로 저장했습니다. 서버를 다시 시작해야 적용됩니다.' : '로컬 전용으로 저장했습니다. 서버를 다시 시작해야 적용됩니다.')} />
      <AdminSection data={data} onSave={(body) => call('/api/auth/admin', 'PUT', body, '관리자 계정을 저장했습니다.')} />
      <AccessSection data={data} onSave={(patch) => call('/api/auth/settings', 'PUT', patch)} />
      <SessionSection data={data} onClear={() => void call('/api/auth/sessions', 'DELETE', undefined, '다른 세션을 모두 끊었습니다.')} />
    </div>
  );
}

function Section({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-[17px] font-semibold text-zinc-200">{title}</h2>
        {sub && <p className="text-[14px] text-zinc-400 mt-1">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

function ModeSection({ data, onToggle }: { data: AuthSettingsResponse; onToggle: (remote: boolean) => void }) {
  const { mode, admin } = data;
  return (
    <Section title="실행 모드" sub="로컬 전용은 이 PC에서만 접속합니다. 원격 허용은 다른 기기에서 접속할 수 있게 모든 네트워크 주소로 엽니다.">
      <div className="flex flex-col md:flex-row gap-2" role="radiogroup" aria-label="실행 모드">
        {[{ v: false, label: '로컬 전용', desc: '127.0.0.1 (기본)' }, { v: true, label: '원격 허용', desc: '0.0.0.0 · 로그인 필요' }].map((o) => (
          <button key={o.label} role="radio" aria-checked={mode.remoteSaved === o.v}
            disabled={o.v && !admin}
            onClick={() => { if (mode.remoteSaved !== o.v) onToggle(o.v); }}
            className={`flex-1 text-left px-3 py-2.5 rounded-lg border ${mode.remoteSaved === o.v ? 'border-violet-500 bg-violet-950/30' : 'border-zinc-700 hover:bg-zinc-800'} disabled:opacity-40`}>
            <div className="text-[15px] text-zinc-100">{o.label}</div>
            <div className="text-[13px] text-zinc-400">{o.desc}</div>
          </button>
        ))}
      </div>
      {!admin && <p className="text-[13px] text-zinc-400">원격 허용은 관리자 계정을 만든 뒤 켤 수 있습니다.</p>}
      <p className="text-[14px] text-zinc-400" data-testid="mode-running">
        지금 실행 중: <span className="font-mono">{mode.runningHost}</span>
        {mode.restartRequired && (
          <span className="ml-2 text-amber-300" data-testid="restart-required">
            저장된 값 <span className="font-mono">{mode.savedHost}</span> · 서버를 다시 시작해야 적용됩니다 (앱이 스스로 재시작하지 않습니다)
          </span>
        )}
      </p>
      <p className="text-[13px] text-zinc-400 leading-4">
        HTTPS는 앱이 직접 하지 않습니다. 집 밖에서 접속하려면 Tailscale(권장)이나 Caddy·nginx 같은 HTTPS 리버스 프록시를 쓰고,
        프록시를 쓰면 아래 "프록시 뒤에서 실행"을 켜세요. 공유기 포트포워딩으로 그대로 여는 것은 권하지 않습니다.
      </p>
    </Section>
  );
}

function AdminSection({ data, onSave }: { data: AuthSettingsResponse; onSave: (b: Record<string, string>) => Promise<boolean> }) {
  const [username, setUsername] = useState(data.admin?.username ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [current, setCurrent] = useState('');
  const needCurrent = !!data.admin && !data.you.local;
  const mismatch = confirm.length > 0 && password !== confirm;
  const canSave = username.trim().length >= 3 && password.length >= 8 && password === confirm && (!needCurrent || current.length > 0);

  async function save() {
    const ok = await onSave({ username: username.trim(), password, ...(needCurrent ? { currentPassword: current } : {}) });
    if (ok) { setPassword(''); setConfirm(''); setCurrent(''); }
  }

  return (
    <Section title="관리자 계정" sub={data.admin ? `현재 아이디 ${data.admin.username} · ${relativeTime(sqliteTime(data.admin.updatedAt))} 변경` : '원격 접속할 때 쓰는 아이디와 비밀번호입니다. 하나만 만들 수 있습니다.'}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-3 gap-y-4">
        <label className="block"><span className="field-label">아이디</span>
          <input aria-label="관리자 아이디" className={input} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" /></label>
        <div className="hidden md:block" />
        <label className="block"><span className="field-label">새 비밀번호 (8자 이상)</span>
          <input aria-label="새 비밀번호" type="password" className={input} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>
        <label className="block"><span className="field-label">비밀번호 확인</span>
          <input aria-label="비밀번호 확인" type="password" className={input} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></label>
        {needCurrent && (
          <label className="block md:col-span-2"><span className="field-label">현재 비밀번호</span>
            <input aria-label="현재 비밀번호" type="password" className={input} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></label>
        )}
      </div>
      {mismatch && <p className="text-[13px] text-red-300">비밀번호가 서로 다릅니다.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button className={`${btn} bg-violet-600 hover:bg-violet-500 text-white`} disabled={!canSave} onClick={() => void save()}>
          {data.admin ? '계정 변경' : '계정 만들기'}
        </button>
        <span className="text-[13px] text-zinc-400">비밀번호를 잊으면 서버 PC에서 <code className="font-mono">pnpm admin:reset</code></span>
      </div>
    </Section>
  );
}

function AccessSection({ data, onSave }: { data: AuthSettingsResponse; onSave: (p: Record<string, unknown>) => Promise<boolean> }) {
  const s = data.settings;
  const [ips, setIps] = useState(s.allowedIps.join('\n'));
  const list = ips.split(/[\n,]/).map((v) => v.trim()).filter(Boolean);
  const changed = list.join(',') !== s.allowedIps.join(',');

  return (
    <Section title="접속 제한">
      <div className="space-y-2">
        <label className="block">
          <span className="field-label">허용 IP (한 줄에 하나, CIDR 가능. 예: 192.168.0.0/24, 100.64.0.0/10)</span>
          <textarea aria-label="허용 IP" rows={4} className={`${input} font-mono`} value={ips} onChange={(e) => setIps(e.target.value)} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button className={`${btn} border border-zinc-700 text-zinc-200 hover:bg-zinc-800`} disabled={!changed} onClick={() => void onSave({ allowedIps: list })}>허용 IP 저장</button>
          <span className="text-[13px] text-zinc-400">지금 접속 IP: <span className="font-mono">{data.you.ip}</span>{data.you.local ? ' (이 PC)' : ''}</span>
        </div>
        {s.allowedIps.length === 0 && (
          <p className="text-[13px] text-amber-300" data-testid="ip-all-warning">비어 있으면 모든 IP에서 로그인 화면에 접근할 수 있습니다. 집 네트워크나 Tailscale 대역만 넣는 것을 권합니다.</p>
        )}
        <p className="text-[13px] text-zinc-400">이 PC(127.0.0.1)에서의 접속은 목록과 관계없이 항상 허용됩니다.</p>
      </div>

      <Toggle label="이 PC에서 접속할 때도 로그인 요구" desc="공용 PC이거나 같은 PC를 여러 사람이 쓸 때. 관리자 계정이 있어야 켤 수 있습니다."
        checked={s.requireLocalLogin} disabled={!data.admin} onChange={(v) => void onSave({ requireLocalLogin: v })} />
      <Toggle label="프록시 뒤에서 실행" desc="Caddy·nginx·Tailscale serve가 같은 PC에서 요청을 넘겨줄 때. 켜면 X-Forwarded-For로 실제 IP를 보고, 프록시를 거친 요청은 로컬로 보지 않습니다."
        checked={s.behindProxy} onChange={(v) => void onSave({ behindProxy: v })} />
      <label className="flex items-center gap-2.5 text-[15px] text-zinc-300">
        로그인 유지 기간
        <select aria-label="로그인 유지 기간" value={s.sessionDays} onChange={(e) => void onSave({ sessionDays: Number(e.target.value) })}
          className="field">
          {[1, 7, 30].map((d) => <option key={d} value={d}>{d}일</option>)}
        </select>
      </label>
    </Section>
  );
}

function Toggle({ label, desc, checked, disabled, onChange }: { label: string; desc: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`flex items-start gap-2.5 ${disabled ? 'opacity-50' : ''}`}>
      <input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-1 accent-violet-500" />
      <span>
        <span className="block text-[15px] text-zinc-200">{label}</span>
        <span className="block text-[13px] text-zinc-400 leading-4">{desc}</span>
      </span>
    </label>
  );
}

function SessionSection({ data, onClear }: { data: AuthSettingsResponse; onClear: () => void }) {
  return (
    <Section title="로그인 세션과 기록">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[14px] text-zinc-400">로그인된 브라우저 {data.sessions.length}개</span>
        <button className={`${btn} border border-zinc-700 text-zinc-200 hover:bg-zinc-800`} disabled={data.sessions.length === 0} onClick={onClear}>다른 세션 모두 끊기</button>
      </div>
      {data.sessions.length > 0 && (
        <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-[14px]">
          <thead><tr className="text-left text-[13px] text-zinc-400"><th className="font-medium py-2 pr-3">IP</th><th className="font-medium py-2 px-3">마지막 사용</th><th className="font-medium py-2 px-3">브라우저</th></tr></thead>
          <tbody>
            {data.sessions.map((s, i) => (
              <tr key={i} className="border-t border-zinc-800 text-zinc-300">
                <td className="py-2.5 pr-3 font-mono">{s.ip}</td>
                <td className="py-2.5 px-3">{relativeTime(sqliteTime(s.lastSeen))}</td>
                <td className="py-2.5 px-3 truncate max-w-[280px] text-zinc-400" title={s.userAgent}>{s.userAgent}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      <div>
        <h3 className="text-[14px] font-medium text-zinc-400 mb-2">최근 기록</h3>
        {data.events.length === 0 ? <p className="text-[14px] text-zinc-500">기록 없음</p> : (
          <ul className="text-[14px] space-y-1" data-testid="auth-events">
            {data.events.map((e, i) => (
              <li key={i} className={`flex flex-wrap md:flex-nowrap gap-x-3 ${e.kind === 'login-failed' ? 'text-red-300' : 'text-zinc-300'}`}>
                <span className="w-24 shrink-0 text-zinc-400" title={e.at}>{relativeTime(sqliteTime(e.at))}</span>
                <span className="w-32 shrink-0">{AUTH_EVENT_LABEL[e.kind] ?? e.kind}</span>
                <span className="font-mono text-zinc-400">{e.ip}</span>
                {e.detail && <span className="text-zinc-400 truncate min-w-0">{e.detail}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

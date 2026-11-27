import { useState } from 'react';
import { api } from '../api/client';
import { apiError } from '../lib/harness';
import { useAuthStore } from '../lib/auth';

export function LoginScreen() {
  const status = useAuthStore((s) => s.status);
  const load = useAuthStore((s) => s.load);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
      setPassword('');
      await load();
    } catch (err) {
      setError(apiError(err).message);
    } finally {
      setBusy(false);
    }
  }

  const noAdmin = status && !status.adminConfigured;

  return (
    <div className="flex items-center justify-center h-screen bg-zinc-900">
      <form onSubmit={(e) => void submit(e)} className="w-[340px] space-y-4" data-testid="login-form">
        <div className="text-center mb-6">
          <div className="w-12 h-12 rounded-xl bg-zinc-900 text-white flex items-center justify-center text-[16px] font-bold mx-auto mb-4 border border-zinc-700">AO</div>
          <h1 className="text-[18px] font-semibold text-zinc-100">AI Office 로그인</h1>
          <p className="text-[13px] text-zinc-500 mt-1">원격 접속은 관리자 로그인이 필요합니다{status?.ip ? ` · 접속 IP ${status.ip}` : ''}</p>
        </div>
        {noAdmin ? (
          <p className="px-3 py-2 rounded-lg bg-amber-950/50 border border-amber-900/60 text-[13px] text-amber-100">
            관리자 계정이 아직 없습니다. 서버 PC에서 앱을 열어 설정 &gt; 보안·원격 접속에서 계정을 만드세요.
          </p>
        ) : (
          <>
            <label className="block">
              <span className="text-[13px] text-zinc-400">아이디</span>
              <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus
                className="mt-1 w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-[14px] text-zinc-100 focus:outline-none focus:border-violet-500" />
            </label>
            <label className="block">
              <span className="text-[13px] text-zinc-400">비밀번호</span>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password"
                className="mt-1 w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-[14px] text-zinc-100 focus:outline-none focus:border-violet-500" />
            </label>
            {error && <p role="alert" className="px-3 py-2 rounded-lg bg-red-950 border border-red-800 text-[13px] text-red-200">{error}</p>}
            <button type="submit" disabled={busy || !username || !password}
              className="w-full py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-[14px] font-medium text-white">
              {busy ? '확인 중…' : '로그인'}
            </button>
          </>
        )}
        {status && !status.https && (
          <p className="text-[12px] text-zinc-500 leading-4">
            암호화되지 않은 http 연결입니다. 집 밖에서 접속한다면 Tailscale이나 HTTPS 리버스 프록시를 쓰세요.
          </p>
        )}
      </form>
    </div>
  );
}

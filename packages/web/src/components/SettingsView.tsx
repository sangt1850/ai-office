import { useState, useEffect, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { useSettingsStore } from '../stores/settings';
import { api } from '../api/client';
import type { Account, AccountAuthType, DoctorCheck } from '@ai-office/shared';
import { requestNotificationPermission } from './Notifier';
import { SecuritySettings } from './SecuritySettings';
import {
  ACCENTS, TERMINAL_PRESETS, resolveTerminalTheme,
  type ThemeMode, type TerminalThemeId,
} from '../lib/themes';

type SettingsTab = 'run' | 'appearance' | 'terminal' | 'account' | 'security' | 'doctor';

export function SettingsView() {
  const [tab, setTab] = useState<SettingsTab>('run');

  return (
    <div className="flex-1 h-full flex flex-col bg-zinc-900 overflow-hidden">
      {/* Header */}
      <div className="shrink-0 border-b border-zinc-800 px-6 pt-6 pb-0">
        <h1 className="text-[18px] font-semibold text-zinc-100 mb-4">설정</h1>
        <div className="flex gap-1" role="tablist">
          <TabButton active={tab === 'run'} onClick={() => setTab('run')}>
            실행 · 알림
          </TabButton>
          <TabButton active={tab === 'appearance'} onClick={() => setTab('appearance')}>
            화면 테마
          </TabButton>
          <TabButton active={tab === 'terminal'} onClick={() => setTab('terminal')}>
            터미널 모양
          </TabButton>
          <TabButton active={tab === 'account'} onClick={() => setTab('account')}>
            계정
          </TabButton>
          <TabButton active={tab === 'security'} onClick={() => setTab('security')}>
            보안 · 원격 접속
          </TabButton>
          <TabButton active={tab === 'doctor'} onClick={() => setTab('doctor')}>
            환경 점검
          </TabButton>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        {tab === 'run' && <RunSettings />}
        {tab === 'doctor' && <DoctorSettings />}
        {tab === 'appearance' && <AppearanceSettings />}
        {tab === 'terminal' && <TerminalSettings />}
        {tab === 'account' && <AccountSettings />}
        {tab === 'security' && <SecuritySettings />}
      </div>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`px-4 py-2 text-[14px] font-medium rounded-t-md transition-colors
        ${active
          ? 'text-zinc-100 bg-zinc-800 border-b-2 border-violet-500'
          : 'text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/50'}`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Run & notification settings
// ---------------------------------------------------------------------------

const MODEL_CHOICES = [
  { value: '', label: 'Claude Code 기본값' },
  { value: 'sonnet', label: 'sonnet' },
  { value: 'opus', label: 'opus' },
  { value: 'haiku', label: 'haiku' },
];

type RunConfig = { terminalModel: string; oneshotModel: string };

function permText(p: string): string {
  if (p === 'granted') return '허용됨';
  if (p === 'denied') return '차단됨 (브라우저 사이트 설정에서 허용)';
  if (p === 'unsupported') return '지원 안 됨';
  return '아직 묻지 않음';
}

function RunSettings() {
  const notify = useSettingsStore((s) => s.notify);
  const updateNotify = useSettingsStore((s) => s.updateNotify);
  const [cfg, setCfg] = useState<RunConfig | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [perm, setPerm] = useState<string>(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

  useEffect(() => {
    api<RunConfig>('/api/config').then(setCfg).catch((e) => setError(String(e)));
  }, []);

  async function save(patch: Partial<RunConfig>) {
    setError(null);
    try {
      const next = await api<RunConfig>('/api/config', { method: 'PATCH', body: JSON.stringify(patch) });
      setCfg(next);
      setSaved('저장됨 · 새로 여는 터미널부터 적용');
      setTimeout(() => setSaved(null), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="max-w-[640px] space-y-8">
      <section className="space-y-4">
        <h2 className="text-[15px] font-semibold text-zinc-200">실행</h2>
        <Field label="터미널 기본 모델">
          <select
            aria-label="터미널 기본 모델"
            value={cfg?.terminalModel ?? ''}
            disabled={!cfg}
            onChange={(e) => void save({ terminalModel: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-[14px] text-zinc-100"
          >
            {MODEL_CHOICES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </Field>
        <Field label="앱 작업 모델 (Bootstrap, 제안 초안, 대화형 수정)">
          <select
            aria-label="앱 작업 모델"
            value={cfg?.oneshotModel ?? 'haiku'}
            disabled={!cfg}
            onChange={(e) => void save({ oneshotModel: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-[14px] text-zinc-100"
          >
            <option value="haiku">haiku</option>
            <option value="sonnet">sonnet</option>
          </select>
        </Field>
        {saved && <p className="text-[12px] text-emerald-400" role="status">{saved}</p>}
        {error && <p className="text-[12px] text-red-400" role="alert">{error}</p>}
      </section>

      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold text-zinc-200">알림</h2>
        <label className="flex items-center gap-2.5 text-[14px] text-zinc-300">
          <input type="checkbox" checked={notify.waiting} onChange={(e) => updateNotify({ waiting: e.target.checked })} />
          권한대기 · 입력대기
        </label>
        <label className="flex items-center gap-2.5 text-[14px] text-zinc-300">
          <input type="checkbox" checked={notify.done} onChange={(e) => updateNotify({ done: e.target.checked })} />
          작업 완료
        </label>
        <label className="flex items-center gap-2.5 text-[14px] text-zinc-300">
          <input type="checkbox" checked={notify.whenVisible} onChange={(e) => updateNotify({ whenVisible: e.target.checked })} />
          보고 있는 터미널도 알림
        </label>
        <label className="flex items-center gap-2.5 text-[14px] text-zinc-300">
          <input type="checkbox" checked={notify.ops} onChange={(e) => updateNotify({ ops: e.target.checked })} />
          운영 경고 (PC 과부하 · 디스크 부족 · 서버 다운 · 새 오류)
        </label>
        <div className="flex items-center gap-3 text-[13px] text-zinc-400">
          <span data-testid="notify-permission">브라우저 알림 권한: {permText(perm)}</span>
          {perm === 'default' && (
            <button onClick={() => void requestNotificationPermission().then((p) => setPerm(p))} className="px-3 py-1 rounded-md bg-zinc-700 hover:bg-zinc-600 text-zinc-100">허용 요청</button>
          )}
        </div>
      </section>
    </div>
  );
}

const DOCTOR_NAMES: Record<string, string> = { claude: 'claude', 'hook-format': '훅 형식 호환', git: 'git', node: 'node', dataDir: '데이터 폴더', port: '포트' };

function DoctorSettings() {
  const [data, setData] = useState<{ ok: boolean; checks: DoctorCheck[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const run = () => {
    setLoading(true);
    api<{ ok: boolean; checks: DoctorCheck[] }>('/api/doctor').then(setData).catch(() => setData(null)).finally(() => setLoading(false));
  };
  useEffect(run, []);
  return (
    <div className="max-w-[640px] space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold text-zinc-200">환경 점검</h2>
        <button onClick={run} disabled={loading} className="px-3 py-1.5 rounded-md bg-zinc-700 hover:bg-zinc-600 text-[13px] text-zinc-100 disabled:opacity-40">{loading ? '점검 중…' : '다시 점검'}</button>
      </div>
      <ul className="divide-y divide-zinc-800 border border-zinc-800 rounded-lg">
        {data?.checks.map((c) => (
          <li key={c.name} className="flex items-center justify-between gap-4 px-4 py-2.5 text-[13px]" data-testid={`doctor-${c.name}`}>
            <span className="text-zinc-300">{DOCTOR_NAMES[c.name] ?? c.name}</span>
            <span className={`text-right break-all ${!c.ok ? 'text-red-400' : c.detail.endsWith('주의') ? 'text-amber-300' : 'text-emerald-400'}`}>{c.detail}</span>
          </li>
        ))}
        {!data && <li className="px-4 py-3 text-[13px] text-zinc-500">{loading ? '점검 중…' : '서버에 연결할 수 없습니다'}</li>}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Terminal Settings
// ---------------------------------------------------------------------------

const FONT_OPTIONS = [
  { label: 'JetBrains Mono', value: "'JetBrains Mono', monospace" },
  { label: 'Fira Code', value: "'Fira Code', monospace" },
  { label: 'Source Code Pro', value: "'Source Code Pro', monospace" },
  { label: 'Pretendard', value: "'Pretendard Variable', 'Pretendard', monospace" },
  { label: 'Consolas (Windows)', value: "'Consolas', monospace" },
  { label: 'Cascadia Code (Windows)', value: "'Cascadia Code', monospace" },
  { label: 'Monaco (macOS)', value: "'Monaco', monospace" },
  { label: 'SF Mono (macOS)', value: "'SF Mono', monospace" },
];

const MODE_OPTIONS: { value: ThemeMode; label: string; hint: string }[] = [
  { value: 'dark', label: '다크', hint: '어두운 화면' },
  { value: 'light', label: '라이트', hint: '밝은 화면' },
  { value: 'system', label: '시스템', hint: 'OS 설정을 따라감' },
];

function AppearanceSettings() {
  const { appearance, updateAppearance } = useSettingsStore();

  return (
    <div className="max-w-md space-y-6" data-testid="appearance-settings">
      <Field label="화면 테마">
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="화면 테마">
          {MODE_OPTIONS.map((m) => {
            const on = appearance.mode === m.value;
            return (
              <button
                key={m.value}
                role="radio"
                aria-checked={on}
                data-testid={`theme-mode-${m.value}`}
                onClick={() => updateAppearance({ mode: m.value })}
                className={`rounded-lg border px-3 py-2.5 text-left transition-colors
                  ${on ? 'border-violet-500 bg-violet-950/40' : 'border-zinc-700 bg-zinc-800 hover:border-zinc-500'}`}
              >
                <div className="text-[14px] font-medium text-zinc-100">{m.label}</div>
                <div className="text-[12px] text-zinc-500">{m.hint}</div>
              </button>
            );
          })}
        </div>
      </Field>

      <Field label="포인트 색">
        <div className="flex gap-2" role="radiogroup" aria-label="포인트 색">
          {ACCENTS.map((a) => {
            const on = appearance.accent === a.id;
            return (
              <button
                key={a.id}
                role="radio"
                aria-checked={on}
                aria-label={a.label}
                title={a.label}
                data-testid={`theme-accent-${a.id}`}
                onClick={() => updateAppearance({ accent: a.id })}
                className={`h-9 w-9 rounded-full border-2 transition-all ${on ? 'border-zinc-100 scale-110' : 'border-transparent hover:scale-105'}`}
                style={{ backgroundColor: a.scale[500] }}
              />
            );
          })}
        </div>
      </Field>

      <p className="text-[13px] text-zinc-500 leading-relaxed">
        터미널 색상은 <span className="text-zinc-300">터미널 모양</span> 탭에서 따로 고릅니다.
        이 브라우저에만 저장되며, 다른 기기에서 접속하면 그 기기에서 다시 고르면 됩니다.
      </p>
    </div>
  );
}

function TerminalSettings() {
  const { terminal, updateTerminal, resetTerminal, appearance, updateAppearance, resolvedTheme } = useSettingsStore();
  const preview = resolveTerminalTheme(appearance.terminalTheme, resolvedTheme);

  return (
    <div className="max-w-md space-y-5">
      <Field label="색상 테마">
        <select
          value={appearance.terminalTheme}
          onChange={(e) => updateAppearance({ terminalTheme: e.target.value as TerminalThemeId })}
          data-testid="terminal-theme-select"
          className="w-full h-8 px-2 rounded-md bg-zinc-800 border border-zinc-700 text-zinc-200 text-[13px] outline-none focus:border-zinc-500"
        >
          <option value="auto">화면 테마 따라가기</option>
          {Object.entries(TERMINAL_PRESETS).map(([id, p]) => (
            <option key={id} value={id}>{p.label}</option>
          ))}
        </select>
        {resolvedTheme === 'light' || TERMINAL_PRESETS[appearance.terminalTheme as keyof typeof TERMINAL_PRESETS]?.light ? (
          <p className="mt-1.5 text-[12px] text-zinc-500">
            밝은 배경에서 Claude Code 글자가 흐리면 터미널에서 <code className="text-zinc-300">/theme</code>으로 Claude Code 쪽 테마도 라이트로 바꿔 주세요.
          </p>
        ) : null}
      </Field>

      <Field label="글꼴">
        <select
          value={terminal.fontFamily}
          onChange={(e) => updateTerminal({ fontFamily: e.target.value })}
          className="w-full h-8 px-2 rounded-md bg-zinc-800 border border-zinc-700 text-zinc-200 text-[13px] outline-none focus:border-zinc-500"
        >
          {FONT_OPTIONS.map((f) => (
            <option key={f.value} value={f.value}>{f.label}</option>
          ))}
        </select>
      </Field>

      <Field label="글자 크기">
        <div className="flex items-center gap-3">
          <input
            type="range" min={10} max={24} step={1}
            value={terminal.fontSize}
            onChange={(e) => updateTerminal({ fontSize: Number(e.target.value) })}
            className="flex-1 accent-violet-500"
          />
          <span className="text-[13px] text-zinc-300 w-8 text-right tabular-nums">
            {terminal.fontSize}
          </span>
        </div>
      </Field>

      <Field label="줄 높이">
        <div className="flex items-center gap-3">
          <input
            type="range" min={1.0} max={2.0} step={0.1}
            value={terminal.lineHeight}
            onChange={(e) => updateTerminal({ lineHeight: Number(e.target.value) })}
            className="flex-1 accent-violet-500"
          />
          <span className="text-[13px] text-zinc-300 w-8 text-right tabular-nums">
            {terminal.lineHeight.toFixed(1)}
          </span>
        </div>
      </Field>

      {/* Preview */}
      <div className="rounded-lg border border-zinc-700 p-3 overflow-hidden" style={{ backgroundColor: preview.background }} data-testid="terminal-preview">
        <div className="text-[12px] mb-2" style={{ color: preview.brightBlack }}>미리보기</div>
        <div
          style={{
            fontFamily: terminal.fontFamily,
            fontSize: `${terminal.fontSize}px`,
            lineHeight: terminal.lineHeight,
            whiteSpace: 'pre',
            color: preview.foreground,
          }}
        >
          <span style={{ color: preview.green }}>claude</span> <span style={{ color: preview.brightBlack }}>&gt;</span> 안녕하세요!{'\n'}
          <span style={{ color: preview.blue }}>const</span> result = <span style={{ color: preview.yellow }}>42</span>;{'\n'}
          <span style={{ color: preview.red }}>error</span> <span style={{ color: preview.magenta }}>warn</span> <span style={{ color: preview.cyan }}>info</span>
        </div>
        <div className="flex gap-1 mt-3">
          {([preview.black, preview.red, preview.green, preview.yellow, preview.blue, preview.magenta, preview.cyan, preview.white,
            preview.brightBlack, preview.brightRed, preview.brightGreen, preview.brightYellow, preview.brightBlue, preview.brightMagenta, preview.brightCyan, preview.brightWhite] as string[]).map((c, i) => (
            <span key={i} className="h-3 flex-1 rounded-sm border border-white/10" style={{ backgroundColor: c }} />
          ))}
        </div>
      </div>

      <button
        onClick={resetTerminal}
        className="text-[13px] text-zinc-500 hover:text-zinc-300 transition-colors"
      >
        기본값으로 초기화
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account Settings
// ---------------------------------------------------------------------------

interface DetectedLogin {
  configDir: string;
  subscriptionType: string;
  rateLimitTier: string;
  suggestedName: string;
  alreadyImported: boolean;
}

function AccountSettings() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [detected, setDetected] = useState<DetectedLogin[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formAuthType, setFormAuthType] = useState<AccountAuthType>('api_key');
  const [formApiKey, setFormApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Login PTY state
  const [loginPtyId, setLoginPtyId] = useState<string | null>(null);
  const [loginDone, setLoginDone] = useState(false);

  async function fetchAccounts() {
    try {
      const [data, logins] = await Promise.all([
        api<Account[]>('/api/accounts'),
        api<DetectedLogin[]>('/api/accounts/detect'),
      ]);
      setAccounts(data);
      setDetected(logins.filter(d => !d.alreadyImported));
    } catch { /* ignore */ }
    setLoading(false);
  }

  useEffect(() => { void fetchAccounts(); }, []);

  function startAdd() {
    setEditId(null);
    setFormName('');
    setFormAuthType('api_key');
    setFormApiKey('');
    setError(null);
    setLoginPtyId(null);
    setLoginDone(false);
    setShowForm(true);
  }

  function startEdit(account: Account) {
    setEditId(account.id);
    setFormName(account.name);
    setFormAuthType(account.authType);
    setFormApiKey('');
    setError(null);
    setLoginPtyId(null);
    setLoginDone(false);
    setShowForm(true);
  }

  async function handleSave() {
    if (!formName.trim()) { setError('이름을 입력하세요'); return; }
    if (formAuthType === 'api_key' && !editId && !formApiKey.trim()) {
      setError('API Key를 입력하세요');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (editId) {
        const patch: Record<string, unknown> = {
          name: formName.trim(),
          authType: formAuthType,
        };
        if (formAuthType === 'api_key' && formApiKey.trim()) {
          patch['apiKey'] = formApiKey.trim();
        }
        await api(`/api/accounts/${editId}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
      } else {
        await api('/api/accounts', {
          method: 'POST',
          body: JSON.stringify({
            name: formName.trim(),
            authType: formAuthType,
            apiKey: formAuthType === 'api_key' ? formApiKey.trim() : undefined,
          }),
        });
      }
      setShowForm(false);
      await fetchAccounts();
    } catch (e) {
      setError(e instanceof Error ? e.message : '오류가 발생했습니다');
    } finally {
      setSaving(false);
    }
  }

  async function handleStartLogin() {
    if (!formName.trim()) { setError('이름을 입력하세요'); return; }
    setError(null);
    // Set a placeholder so LoginTerminal mounts and connects WS first,
    // then start the actual PTY after WS is ready
    setLoginPtyId('pending');
    setLoginDone(false);
  }

  // Called by LoginTerminal when WS is connected and ready
  async function handleLoginWsReady(setPtyId: (id: string) => void) {
    try {
      const result = await api<{ accountId: string; ptyId: string }>('/api/accounts/login', {
        method: 'POST',
        body: JSON.stringify({ name: formName.trim(), cols: 80, rows: 16 }),
      });
      setLoginPtyId(result.ptyId);
      setPtyId(result.ptyId);
    } catch (e) {
      setError(e instanceof Error ? e.message : '로그인 시작 실패');
      setLoginPtyId(null);
    }
  }

  function handleLoginComplete() {
    setLoginDone(true);
    setLoginPtyId(null);
    setShowForm(false);
    void fetchAccounts();
  }

  async function handleCancelLogin() {
    if (loginPtyId) {
      try {
        await api(`/api/accounts/login/${loginPtyId}`, { method: 'DELETE' });
      } catch { /* ignore */ }
    }
    setLoginPtyId(null);
  }

  async function handleDelete(id: string) {
    try {
      await api(`/api/accounts/${id}`, { method: 'DELETE' });
      await fetchAccounts();
    } catch { /* ignore */ }
  }

  async function handleImportLogin(d: DetectedLogin) {
    try {
      await api('/api/accounts/import', {
        method: 'POST',
        body: JSON.stringify({ configDir: d.configDir, name: d.suggestedName }),
      });
      await fetchAccounts();
    } catch { /* ignore */ }
  }

  async function handleSetDefault(id: string) {
    try {
      await api(`/api/accounts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDefault: true }),
      });
      await fetchAccounts();
    } catch { /* ignore */ }
  }

  if (loading) {
    return <div className="text-[14px] text-zinc-500">로딩 중...</div>;
  }

  return (
    <div className="max-w-lg space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-[14px] font-medium text-zinc-300">
          등록된 계정 ({accounts.length})
        </span>
        <button
          onClick={startAdd}
          className="px-3 py-1.5 rounded-md bg-zinc-700 hover:bg-zinc-600 text-zinc-200 text-[13px] font-medium transition-colors"
        >
          + 계정 추가
        </button>
      </div>

      {/* Detected logins banner */}
      {detected.length > 0 && (
        <div className="p-3 rounded-lg border border-green-800/50 bg-green-900/20 space-y-2">
          <div className="text-[13px] text-green-400 font-medium">
            로그인된 Claude 계정이 감지되었습니다
          </div>
          {detected.map((d) => (
            <div key={d.configDir} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[13px] text-zinc-200 font-medium">{d.suggestedName}</span>
                <span className="text-[12px] text-zinc-500 font-mono ml-2">{d.configDir}</span>
              </div>
              <button
                onClick={() => handleImportLogin(d)}
                className="px-3 py-1 rounded-md bg-green-700 hover:bg-green-600 text-white text-[12px] font-medium transition-colors shrink-0"
              >
                가져오기
              </button>
            </div>
          ))}
        </div>
      )}

      {accounts.length === 0 && !showForm && detected.length === 0 && (
        <div className="py-8 text-center text-[14px] text-zinc-500">
          등록된 계정이 없습니다. 계정을 추가하면 프로젝트에서 사용할 수 있습니다.
        </div>
      )}

      {/* Account list */}
      <div className="space-y-2">
        {accounts.map((a) => (
          <div
            key={a.id}
            className="flex items-center gap-3 px-4 py-3 rounded-lg border border-zinc-700 bg-zinc-800/50"
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-medium text-zinc-200">{a.name}</span>
                {a.isDefault && (
                  <span className="text-[11px] text-violet-400 bg-violet-900/30 px-1.5 py-0.5 rounded">
                    기본
                  </span>
                )}
                <span className={`text-[11px] px-1.5 py-0.5 rounded ${
                  a.authType === 'login'
                    ? 'text-green-400 bg-green-900/30'
                    : 'text-blue-400 bg-blue-900/30'
                }`}>
                  {a.authType === 'login' ? '로그인' : 'API Key'}
                </span>
              </div>
              <span className="text-[13px] text-zinc-500 font-mono">
                {a.authType === 'login'
                  ? (a.configDir || '~/.claude')
                  : a.apiKey}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {!a.isDefault && (
                <button
                  onClick={() => handleSetDefault(a.id)}
                  title="기본 계정으로 설정"
                  className="px-2 py-1 rounded text-[12px] text-zinc-500 hover:text-zinc-200 hover:bg-zinc-700 transition-colors"
                >
                  기본
                </button>
              )}
              <button
                onClick={() => startEdit(a)}
                className="px-2 py-1 rounded text-[12px] text-zinc-500 hover:text-zinc-200 hover:bg-zinc-700 transition-colors"
              >
                편집
              </button>
              <button
                onClick={() => handleDelete(a.id)}
                className="px-2 py-1 rounded text-[12px] text-red-500 hover:text-red-400 hover:bg-zinc-700 transition-colors"
              >
                삭제
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Inline form */}
      {showForm && (
        <div className="p-4 rounded-lg border border-zinc-600 bg-zinc-800 space-y-3">
          <div className="text-[14px] font-medium text-zinc-200">
            {editId ? '계정 편집' : '계정 추가'}
          </div>

          {error && (
            <div className="px-3 py-2 rounded-md bg-red-900/40 border border-red-800 text-[13px] text-red-400">
              {error}
            </div>
          )}

          <Field label="계정 이름">
            <input
              type="text"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="회사 클로드"
              disabled={!!loginPtyId}
              className="w-full px-3 py-2 rounded-md border border-zinc-700 text-[14px] text-zinc-100 bg-zinc-900 outline-none focus:border-zinc-500 placeholder-zinc-600 disabled:opacity-50"
            />
          </Field>

          <Field label="인증 방식">
            <div className="flex gap-2">
              <AuthTypeButton
                active={formAuthType === 'api_key'}
                onClick={() => { if (!loginPtyId) setFormAuthType('api_key'); }}
                label="API Key"
                desc="ANTHROPIC_API_KEY 직접 입력"
                disabled={!!loginPtyId}
              />
              <AuthTypeButton
                active={formAuthType === 'login'}
                onClick={() => { if (!loginPtyId) setFormAuthType('login'); }}
                label="로그인"
                desc="브라우저에서 Anthropic 로그인"
                disabled={!!loginPtyId}
              />
            </div>
          </Field>

          {formAuthType === 'api_key' && (
            <>
              <Field label={editId ? 'API Key (변경 시에만 입력)' : 'API Key'}>
                <input
                  type="password"
                  value={formApiKey}
                  onChange={(e) => setFormApiKey(e.target.value)}
                  placeholder="sk-ant-..."
                  className="w-full px-3 py-2 rounded-md border border-zinc-700 text-[14px] text-zinc-100 bg-zinc-900 outline-none focus:border-zinc-500 placeholder-zinc-600 font-mono"
                />
              </Field>
              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => setShowForm(false)}
                  className="px-4 py-2 rounded-md border border-zinc-700 text-[13px] text-zinc-300 hover:bg-zinc-700 transition-colors"
                >
                  취소
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="px-4 py-2 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium transition-colors disabled:opacity-50"
                >
                  {saving ? '저장 중...' : '저장'}
                </button>
              </div>
            </>
          )}

          {formAuthType === 'login' && !loginPtyId && !loginDone && (
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setShowForm(false)}
                className="px-4 py-2 rounded-md border border-zinc-700 text-[13px] text-zinc-300 hover:bg-zinc-700 transition-colors"
              >
                취소
              </button>
              {editId ? (
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="px-4 py-2 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium transition-colors disabled:opacity-50"
                >
                  {saving ? '저장 중...' : '저장'}
                </button>
              ) : (
                <button
                  onClick={handleStartLogin}
                  className="px-4 py-2 rounded-md bg-green-700 hover:bg-green-600 text-white text-[13px] font-medium transition-colors"
                >
                  로그인 시작
                </button>
              )}
            </div>
          )}

          {formAuthType === 'login' && loginPtyId && (
            <div className="space-y-2">
              <div className="text-[13px] text-zinc-400">
                아래 터미널에서 로그인을 완료하세요. 브라우저가 자동으로 열립니다.
              </div>
              <LoginTerminal
                onReady={(setPtyId) => handleLoginWsReady(setPtyId)}
                onDone={handleLoginComplete}
              />
              <button
                onClick={handleCancelLogin}
                className="px-4 py-2 rounded-md border border-zinc-700 text-[13px] text-red-400 hover:bg-zinc-700 transition-colors"
              >
                취소
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Login Mini Terminal
// ---------------------------------------------------------------------------

function LoginTerminal({ onReady, onDone }: {
  onReady: (setPtyId: (id: string) => void) => void;
  onDone: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const ptyIdRef = useRef<string | null>(null);
  const readyCalled = useRef(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: 'bar',
      fontSize: 13,
      fontFamily: "'JetBrains Mono', monospace",
      lineHeight: 1.4,
      rows: 16,
      cols: 80,
      theme: resolveTerminalTheme(
        useSettingsStore.getState().appearance.terminalTheme,
        useSettingsStore.getState().resolvedTheme,
      ),
      scrollback: 500,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    requestAnimationFrame(() => fit.fit());
    termRef.current = term;

    term.write('로그인 준비 중...\r\n');

    // Connect WS first, then start PTY
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!readyCalled.current) {
        readyCalled.current = true;
        onReadyRef.current((id: string) => {
          ptyIdRef.current = id;
        });
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data as string) as Record<string, unknown>;
        const curPtyId = ptyIdRef.current;
        if (!curPtyId) return;

        if (data['type'] === 'pty.output' && data['ptyId'] === curPtyId && data['data']) {
          term.write(data['data'] as string);
        }
        if (data['type'] === 'account.login_done' && data['ptyId'] === curPtyId) {
          term.write('\r\n\x1b[32m로그인 완료!\x1b[0m\r\n');
          setTimeout(() => onDoneRef.current(), 1000);
        }
      } catch { /* ignore */ }
    };

    // Input → WS
    term.onData((data) => {
      const curPtyId = ptyIdRef.current;
      if (curPtyId && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pty.input', ptyId: curPtyId, data }));
      }
    });

    return () => {
      ws.close();
      term.dispose();
      termRef.current = null;
      wsRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={containerRef}
      className="rounded-lg border border-zinc-700 overflow-hidden"
      style={{ height: '320px' }}
    />
  );
}

// ---------------------------------------------------------------------------
// Shared Components
// ---------------------------------------------------------------------------

function AuthTypeButton({ active, onClick, label, desc, disabled }: {
  active: boolean;
  onClick: () => void;
  label: string;
  desc: string;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex-1 flex flex-col items-start gap-0.5 px-3 py-2.5 rounded-lg border transition-colors text-left
        ${disabled ? 'opacity-50 cursor-not-allowed' : ''}
        ${active
          ? 'border-violet-500/50 bg-violet-900/20 text-violet-300'
          : 'border-zinc-700 bg-zinc-900/50 text-zinc-500 hover:border-zinc-600 hover:text-zinc-300'}`}
    >
      <span className="text-[13px] font-medium">{label}</span>
      <span className="text-[11px] opacity-70">{desc}</span>
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-[13px] text-zinc-400">{label}</label>
      {children}
    </div>
  );
}

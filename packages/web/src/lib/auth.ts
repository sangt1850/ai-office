import { create } from 'zustand';
import { api } from '../api/client';

export interface ModeInfo {
  runningHost: string;
  savedHost: string;
  remoteRunning: boolean;
  remoteSaved: boolean;
  restartRequired: boolean;
}

export interface AuthStatus {
  authenticated: boolean;
  local: boolean;
  ip: string;
  https: boolean;
  adminConfigured: boolean;
  username: string | null;
  mode: ModeInfo;
}

export interface AuthSettings {
  allowedIps: string[];
  requireLocalLogin: boolean;
  behindProxy: boolean;
  sessionDays: number;
}

export interface AuthSettingsResponse {
  settings: AuthSettings;
  admin: { username: string; updatedAt: string } | null;
  sessions: { createdAt: string; lastSeen: string; expiresAt: string; ip: string; userAgent: string }[];
  events: { at: string; ip: string; kind: string; detail: string }[];
  mode: ModeInfo;
  you: { ip: string; local: boolean; https: boolean };
}

interface AuthState {
  status: AuthStatus | null;
  error: string | null;
  load: () => Promise<AuthStatus | null>;
}

export const useAuthStore = create<AuthState>((set) => ({
  status: null,
  error: null,
  load: async () => {
    try {
      const status = await api<AuthStatus>('/api/auth/status');
      set({ status, error: null });
      return status;
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      set({ error: /IP not allowed/.test(raw) ? '이 IP에서는 접속할 수 없습니다.' : '서버에 연결할 수 없습니다' });
      return null;
    }
  },
}));

// Any 401 from the API means the session ended (expired, signed out elsewhere): re-check.
if (typeof window !== 'undefined') {
  window.addEventListener('aio:unauthorized', () => { void useAuthStore.getState().load(); });
}

export const AUTH_EVENT_LABEL: Record<string, string> = {
  'login': '로그인',
  'login-failed': '로그인 실패',
  'logout': '로그아웃',
  'admin-created': '관리자 계정 생성',
  'admin-changed': '관리자 계정 변경',
  'admin-reset': '관리자 초기화',
  'settings-changed': '보안 설정 변경',
  'remote-on': '원격 허용 켬',
  'remote-off': '원격 허용 끔',
  'sessions-cleared': '다른 세션 끊기',
};

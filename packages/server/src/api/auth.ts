import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AdminInputSchema, SESSION_COOKIE, adminInfo, authorize, clearLoginFailures, clientContext, createSession,
  deleteOtherSessions, deleteSession, getAuthSettings, ipAllowed, isLoopbackHost, listSessions, logAuthEvent,
  loginLockedUntil, parseCookies, recentAuthEvents, recordLoginFailure, saveAuthSettings, setAdmin, verifyAdmin,
  type ClientContext,
} from '../core/auth.js';
import { getBootHost, savedServerHost, updateServerHost } from '../config.js';

function info(request: FastifyRequest) {
  return { socketIp: request.socket.remoteAddress, headers: request.headers, path: request.url.split('?')[0] ?? '' };
}

function ctxOf(request: FastifyRequest): ClientContext {
  return clientContext(info(request));
}

function sessionToken(request: FastifyRequest): string | undefined {
  return parseCookies(request.headers.cookie)[SESSION_COOKIE];
}

function setSessionCookie(reply: FastifyReply, token: string, maxAgeSec: number, secure: boolean): void {
  const parts = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (secure) parts.push('Secure');
  reply.header('set-cookie', parts.join('; '));
}

function clearSessionCookie(reply: FastifyReply): void {
  reply.header('set-cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
}

function modeInfo() {
  const running = getBootHost();
  const saved = savedServerHost();
  return {
    runningHost: running,
    savedHost: saved,
    remoteRunning: !isLoopbackHost(running),
    remoteSaved: !isLoopbackHost(saved),
    restartRequired: running !== saved,
  };
}

export function registerAuthRoutes(app: FastifyInstance): void {
  /** What the web UI needs before showing anything: am I in, do I need to log in? */
  app.get('/api/auth/status', async (request) => {
    const decision = authorize({ ...info(request), path: '/api/auth/check' });
    const admin = adminInfo();
    return {
      authenticated: decision.ok,
      local: decision.ctx.local,
      ip: decision.ctx.ip,
      https: decision.ctx.https,
      adminConfigured: !!admin,
      username: decision.ok ? admin?.username ?? null : null,
      mode: modeInfo(),
    };
  });

  app.post('/api/auth/login', async (request, reply) => {
    const ctx = ctxOf(request);
    const body = z.object({ username: z.string().max(64), password: z.string().max(200) }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid body' });
    if (!adminInfo()) return reply.code(409).send({ error: '관리자 계정이 아직 없습니다. 서버 PC에서 설정하세요.' });

    const locked = loginLockedUntil(ctx.ip);
    if (locked) {
      const min = Math.ceil((locked - Date.now()) / 60_000);
      return reply.code(429).send({ error: `로그인 실패가 많아 ${min}분 동안 잠겼습니다.` });
    }
    if (!verifyAdmin(body.data.username, body.data.password)) {
      recordLoginFailure(ctx.ip);
      logAuthEvent(ctx.ip, 'login-failed', body.data.username.slice(0, 64));
      return reply.code(401).send({ error: '아이디 또는 비밀번호가 맞지 않습니다.' });
    }
    clearLoginFailures(ctx.ip);
    const s = createSession(ctx.ip, request.headers['user-agent']);
    setSessionCookie(reply, s.token, s.maxAgeSec, ctx.https);
    logAuthEvent(ctx.ip, 'login');
    return { ok: true };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    deleteSession(sessionToken(request));
    clearSessionCookie(reply);
    logAuthEvent(ctxOf(request).ip, 'logout');
    return { ok: true };
  });

  app.get('/api/auth/settings', async (request) => {
    const ctx = ctxOf(request);
    return {
      settings: getAuthSettings(),
      admin: adminInfo(),
      sessions: listSessions(),
      events: recentAuthEvents(),
      mode: modeInfo(),
      you: { ip: ctx.ip, local: ctx.local, https: ctx.https },
    };
  });

  app.put('/api/auth/admin', async (request, reply) => {
    const ctx = ctxOf(request);
    const parsed = AdminInputSchema.extend({ currentPassword: z.string().max(200).optional() }).safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ') });
    }
    const existing = adminInfo();
    // From another machine, changing the account needs the current password.
    if (existing && !ctx.local && !verifyAdmin(existing.username, parsed.data.currentPassword ?? '')) {
      return reply.code(403).send({ error: '현재 비밀번호가 맞지 않습니다.' });
    }
    setAdmin(parsed.data.username, parsed.data.password);
    logAuthEvent(ctx.ip, existing ? 'admin-changed' : 'admin-created', parsed.data.username);
    return { admin: adminInfo() };
  });

  app.put('/api/auth/settings', async (request, reply) => {
    const ctx = ctxOf(request);
    const parsed = z.object({
      allowedIps: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
      requireLocalLogin: z.boolean().optional(),
      behindProxy: z.boolean().optional(),
      sessionDays: z.number().int().min(1).max(90).optional(),
    }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid body' });
    const patch = parsed.data;
    if (patch.requireLocalLogin && !adminInfo()) {
      return reply.code(400).send({ error: '관리자 계정을 먼저 만들어야 합니다.' });
    }
    if (patch.allowedIps && patch.allowedIps.length > 0 && !ctx.local && !ipAllowed(ctx.ip, patch.allowedIps)) {
      return reply.code(400).send({ error: `지금 접속한 IP(${ctx.ip})가 목록에 없어 저장하면 접속이 끊깁니다.` });
    }
    try {
      const next = saveAuthSettings(patch);
      logAuthEvent(ctx.ip, 'settings-changed', Object.keys(patch).join(','));
      return { settings: next };
    } catch (err) {
      const e = err as Error & { status?: number };
      return reply.code(e.status ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/auth/mode', async (request, reply) => {
    const ctx = ctxOf(request);
    const parsed = z.object({ remote: z.boolean() }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid body' });
    if (parsed.data.remote && !adminInfo()) {
      return reply.code(400).send({ error: '원격 허용 전에 관리자 계정을 만들어야 합니다.' });
    }
    updateServerHost(parsed.data.remote ? '0.0.0.0' : '127.0.0.1');
    logAuthEvent(ctx.ip, parsed.data.remote ? 'remote-on' : 'remote-off');
    return { mode: modeInfo() };
  });

  /** Sign out every other browser (keeps the caller's own session). */
  app.delete('/api/auth/sessions', async (request) => {
    const removed = deleteOtherSessions(sessionToken(request));
    logAuthEvent(ctxOf(request).ip, 'sessions-cleared', String(removed));
    return { removed };
  });
}

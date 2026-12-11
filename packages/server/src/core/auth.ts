/**
 * Remote access security (ARCHITECTURE 19): admin account, login sessions,
 * allowed IPs, request authorization. Single admin per instance; no user accounts.
 */
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import net from 'node:net';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { loadConfig } from '../config.js';

// ── Settings ──────────────────────────────────────────────

export const AuthSettingsSchema = z.object({
  allowedIps: z.array(z.string()).default([]),
  requireLocalLogin: z.boolean().default(false),
  behindProxy: z.boolean().default(false),
  sessionDays: z.number().int().min(1).max(90).default(7),
});
export type AuthSettings = z.infer<typeof AuthSettingsSchema>;

const SETTINGS_KEY = 'auth';

export function getAuthSettings(): AuthSettings {
  const row = getDb().prepare('SELECT value FROM app_setting WHERE key = ?').get(SETTINGS_KEY);
  if (!row) return AuthSettingsSchema.parse({});
  try {
    const parsed = AuthSettingsSchema.safeParse(JSON.parse(String(row['value'])));
    return parsed.success ? parsed.data : AuthSettingsSchema.parse({});
  } catch {
    return AuthSettingsSchema.parse({});
  }
}

export function saveAuthSettings(patch: Partial<AuthSettings>): AuthSettings {
  const next = AuthSettingsSchema.parse({ ...getAuthSettings(), ...patch });
  for (const entry of next.allowedIps) {
    if (!parseIpRule(entry)) throw Object.assign(new Error(`잘못된 IP 또는 CIDR: ${entry}`), { status: 400 });
  }
  getDb().prepare(
    `INSERT INTO app_setting (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

// ── IP helpers ────────────────────────────────────────────

/** Strip the IPv4-mapped IPv6 prefix so '::ffff:10.0.0.1' matches IPv4 rules. */
export function normalizeIp(ip: string): string {
  const v = ip.trim();
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(v);
  return m?.[1] ?? v;
}

export function isLoopback(ip: string | undefined): boolean {
  if (!ip) return false;
  const v = normalizeIp(ip);
  return v === '::1' || /^127\./.test(v);
}

interface IpRule { address: string; prefix: number; family: 'ipv4' | 'ipv6' }

export function parseIpRule(rule: string): IpRule | null {
  const [addrRaw, prefixRaw] = rule.trim().split('/');
  if (!addrRaw) return null;
  const address = normalizeIp(addrRaw);
  const kind = net.isIP(address);
  if (kind === 0) return null;
  const family = kind === 4 ? 'ipv4' : 'ipv6';
  const max = kind === 4 ? 32 : 128;
  const prefix = prefixRaw === undefined ? max : Number(prefixRaw);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) return null;
  return { address, prefix, family };
}

export function ipAllowed(ip: string, rules: string[]): boolean {
  if (rules.length === 0) return true;
  const addr = normalizeIp(ip);
  const kind = net.isIP(addr);
  if (kind === 0) return false;
  const list = new net.BlockList();
  for (const r of rules) {
    const p = parseIpRule(r);
    if (p) list.addSubnet(p.address, p.prefix, p.family);
  }
  return list.check(addr, kind === 4 ? 'ipv4' : 'ipv6');
}

// ── Admin account ─────────────────────────────────────────

function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString('hex');
}

export function adminInfo(): { username: string; updatedAt: string } | null {
  const row = getDb().prepare('SELECT username, updated_at FROM admin_auth WHERE id = 1').get();
  if (!row) return null;
  return { username: String(row['username']), updatedAt: String(row['updated_at']) };
}

export const AdminInputSchema = z.object({
  username: z.string().trim().min(3).max(64).regex(/^[A-Za-z0-9._@-]+$/, '영문, 숫자, . _ @ - 만 쓸 수 있습니다'),
  password: z.string().min(8).max(200),
});

export function setAdmin(username: string, password: string): void {
  const salt = randomBytes(16).toString('hex');
  getDb().prepare(
    `INSERT INTO admin_auth (id, username, password_hash, salt, updated_at) VALUES (1, ?, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET username = excluded.username, password_hash = excluded.password_hash,
       salt = excluded.salt, updated_at = excluded.updated_at`,
  ).run(username, hashPassword(password, salt), salt);
}

export function verifyAdmin(username: string, password: string): boolean {
  const row = getDb().prepare('SELECT username, password_hash, salt FROM admin_auth WHERE id = 1').get();
  if (!row) return false;
  const expected = Buffer.from(String(row['password_hash']), 'hex');
  const actual = Buffer.from(hashPassword(password, String(row['salt'])), 'hex');
  const sameHash = expected.length === actual.length && timingSafeEqual(expected, actual);
  return sameHash && username === String(row['username']);
}

/** Remove the admin account and every session (used by `pnpm admin:reset`). */
export function resetAdmin(): void {
  const db = getDb();
  db.prepare('DELETE FROM admin_auth').run();
  db.prepare('DELETE FROM auth_session').run();
  logAuthEvent(null, 'admin-reset');
}

// ── Sessions ──────────────────────────────────────────────

export const SESSION_COOKIE = 'aio_session';

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(ip: string, userAgent: string | undefined): { token: string; maxAgeSec: number } {
  const days = getAuthSettings().sessionDays;
  const token = randomBytes(32).toString('hex');
  getDb().prepare(
    `INSERT INTO auth_session (token_hash, expires_at, ip, user_agent) VALUES (?, datetime('now', ?), ?, ?)`,
  ).run(tokenHash(token), `+${days} days`, ip, (userAgent ?? '').slice(0, 300));
  return { token, maxAgeSec: days * 86400 };
}

export function validSession(token: string | undefined): boolean {
  if (!token) return false;
  const db = getDb();
  const h = tokenHash(token);
  const row = db.prepare(`SELECT 1 FROM auth_session WHERE token_hash = ? AND expires_at > datetime('now')`).get(h);
  if (!row) return false;
  db.prepare(`UPDATE auth_session SET last_seen = datetime('now') WHERE token_hash = ?`).run(h);
  return true;
}

export function deleteSession(token: string | undefined): void {
  if (!token) return;
  getDb().prepare('DELETE FROM auth_session WHERE token_hash = ?').run(tokenHash(token));
}

/** Delete every session except the given one (pass undefined to delete all). */
export function deleteOtherSessions(keepToken: string | undefined): number {
  const db = getDb();
  db.prepare(`DELETE FROM auth_session WHERE expires_at <= datetime('now')`).run();
  if (!keepToken) return db.prepare('DELETE FROM auth_session').run().changes;
  return db.prepare('DELETE FROM auth_session WHERE token_hash != ?').run(tokenHash(keepToken)).changes;
}

export function listSessions(): { createdAt: string; lastSeen: string; expiresAt: string; ip: string; userAgent: string }[] {
  return getDb().prepare(
    `SELECT created_at, last_seen, expires_at, ip, user_agent FROM auth_session
     WHERE expires_at > datetime('now') ORDER BY last_seen DESC LIMIT 50`,
  ).all().map((r) => ({
    createdAt: String(r['created_at']), lastSeen: String(r['last_seen']), expiresAt: String(r['expires_at']),
    ip: String(r['ip'] ?? ''), userAgent: String(r['user_agent'] ?? ''),
  }));
}

// ── Login throttling and audit ────────────────────────────

const MAX_FAILS = 5;
const LOCK_MS = 10 * 60_000;
const fails = new Map<string, { count: number; lockedUntil: number }>();

export function loginLockedUntil(ip: string): number | null {
  const f = fails.get(ip);
  if (f && f.lockedUntil > Date.now()) return f.lockedUntil;
  return null;
}

export function recordLoginFailure(ip: string): void {
  const f = fails.get(ip) ?? { count: 0, lockedUntil: 0 };
  if (f.lockedUntil && f.lockedUntil <= Date.now()) { f.count = 0; f.lockedUntil = 0; }
  f.count += 1;
  if (f.count >= MAX_FAILS) f.lockedUntil = Date.now() + LOCK_MS;
  fails.set(ip, f);
}

export function clearLoginFailures(ip: string): void {
  fails.delete(ip);
}

/** Test helper. */
export function resetLoginThrottle(): void {
  fails.clear();
}

export function logAuthEvent(ip: string | null, kind: string, detail?: string): void {
  const db = getDb();
  db.prepare('INSERT INTO auth_event (ip, kind, detail) VALUES (?, ?, ?)').run(ip, kind, detail ?? null);
  db.prepare(`DELETE FROM auth_event WHERE at < datetime('now', '-90 days')`).run();
}

export function recentAuthEvents(limit = 30): { at: string; ip: string; kind: string; detail: string }[] {
  return getDb().prepare('SELECT at, ip, kind, detail FROM auth_event ORDER BY id DESC LIMIT ?').all(limit).map((r) => ({
    at: String(r['at']), ip: String(r['ip'] ?? ''), kind: String(r['kind']), detail: String(r['detail'] ?? ''),
  }));
}

// ── Request authorization ─────────────────────────────────

export interface RequestInfo {
  /** Address of the TCP peer. */
  socketIp: string | undefined;
  headers: Record<string, string | string[] | undefined>;
}

export interface ClientContext {
  /** Best guess of the real client address. */
  ip: string;
  /** True only for a direct connection from this machine (not via a proxy). */
  local: boolean;
  /** True when the connection reached us through the configured reverse proxy. */
  viaProxy: boolean;
  https: boolean;
}

function header(h: RequestInfo['headers'], name: string): string | undefined {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
}

export function clientContext(req: RequestInfo, settings = getAuthSettings()): ClientContext {
  const socketIp = normalizeIp(req.socketIp ?? '');
  const xff = header(req.headers, 'x-forwarded-for');
  const viaProxy = settings.behindProxy && isLoopback(socketIp) && !!xff;
  // The proxy appends the address it saw, so the rightmost entry is the trustworthy one.
  const ip = viaProxy ? normalizeIp(xff!.split(',').map((s) => s.trim()).filter(Boolean).pop() ?? socketIp) : socketIp;
  const proto = viaProxy ? header(req.headers, 'x-forwarded-proto') : undefined;
  return { ip, local: !viaProxy && isLoopback(socketIp), viaProxy, https: proto === 'https' };
}

export function parseCookies(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

export type AuthDecision =
  | { ok: true; ctx: ClientContext; via: 'local' | 'session' | 'token' | 'public' }
  | { ok: false; ctx: ClientContext; status: 401 | 403; error: string };

/** Paths anyone who passes the IP check may call (login flow, liveness). */
const PUBLIC_PATHS = new Set(['/api/health', '/api/auth/status', '/api/auth/login', '/api/auth/logout']);

export function authorize(req: RequestInfo & { path: string }): AuthDecision {
  const settings = getAuthSettings();
  const ctx = clientContext(req, settings);

  // Hook reports come from claude processes on this machine and carry no credentials.
  if (req.path.startsWith('/api/hooks/')) {
    return ctx.local ? { ok: true, ctx, via: 'local' } : { ok: false, ctx, status: 403, error: 'Hooks are local only' };
  }

  if (!ctx.local && !ipAllowed(ctx.ip, settings.allowedIps)) {
    return { ok: false, ctx, status: 403, error: 'IP not allowed' };
  }
  if (PUBLIC_PATHS.has(req.path)) return { ok: true, ctx, via: 'public' };

  // Local use stays login-free unless asked otherwise (and only once an admin exists to log in with).
  if (ctx.local && (!settings.requireLocalLogin || !adminInfo())) return { ok: true, ctx, via: 'local' };

  const cookies = parseCookies(header(req.headers, 'cookie'));
  if (validSession(cookies[SESSION_COOKIE])) return { ok: true, ctx, via: 'session' };

  const bearer = header(req.headers, 'authorization')?.replace(/^Bearer\s+/i, '');
  if (bearer && safeEqual(bearer, loadConfig().server.token)) return { ok: true, ctx, via: 'token' };

  return { ok: false, ctx, status: 401, error: 'Unauthorized' };
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Ports our own web UI is served from: the server itself and the Vite dev server. */
export function uiPorts(): number[] {
  const { port, webPort } = loadConfig().server;
  return [port, webPort];
}

function urlPort(u: URL): number {
  if (u.port) return Number(u.port);
  return u.protocol === 'https:' ? 443 : 80;
}

/** A loopback origin (localhost, 127.0.0.1, [::1]) on one of our UI ports. */
export function loopbackUiOrigin(origin: string, ports: number[] = uiPorts()): boolean {
  let o: URL;
  try { o = new URL(origin); } catch { return false; }
  if (o.protocol !== 'http:' && o.protocol !== 'https:') return false;
  const loopback = o.hostname === 'localhost' || o.hostname === '127.0.0.1' || o.hostname === '[::1]';
  return loopback && ports.includes(urlPort(o));
}

/**
 * A browser may only open the WebSocket (terminal input!) from our own page:
 * same host as the request, or a loopback origin on our UI ports (another local page must not).
 */
export function originAllowed(origin: string | undefined, host: string | undefined, ports: number[] = uiPorts()): boolean {
  if (!origin) return true; // non-browser clients
  let o: URL;
  try { o = new URL(origin); } catch { return false; }
  if (host && o.host === host) return true;
  return loopbackUiOrigin(origin, ports);
}

export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

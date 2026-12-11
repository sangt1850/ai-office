import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { randomBytes } from 'node:crypto';
import { AppConfigSchema, type AppConfig } from '@ai-office/shared';

function getDefaultDataDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env['APPDATA'];
    if (appData) return path.join(appData, 'ai-office');
  }
  return path.join(process.env['HOME'] ?? '~', '.ai-office');
}

let _config: AppConfig | undefined;
let _dataDir: string | undefined;

export function getDataDir(): string {
  if (!_dataDir) {
    _dataDir = process.env['AI_OFFICE_DATA_DIR'] ?? getDefaultDataDir();
  }
  return _dataDir;
}

export function loadConfig(): AppConfig {
  if (_config) return _config;

  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  const configPath = path.join(dataDir, 'config.yaml');
  let raw: Record<string, unknown> = {};

  if (fs.existsSync(configPath)) {
    const text = fs.readFileSync(configPath, 'utf-8');
    raw = (parseYaml(text) as Record<string, unknown>) ?? {};
  }

  // Generate token if not present
  const serverRaw = (raw['server'] ?? {}) as Record<string, unknown>;
  if (!serverRaw['token']) {
    serverRaw['token'] = randomBytes(32).toString('hex');
    raw['server'] = serverRaw;
    fs.writeFileSync(configPath, stringifyYaml(raw), 'utf-8');
  }

  _config = AppConfigSchema.parse(raw);
  const portOverride = Number(process.env['AI_OFFICE_PORT']);
  if (Number.isInteger(portOverride) && portOverride > 0) _config.server.port = portOverride;
  // Same variable the Vite config reads, so a moved dev web port is trusted automatically
  const webPortOverride = Number(process.env['AIOFFICE_WEB_PORT']);
  if (Number.isInteger(webPortOverride) && webPortOverride > 0) _config.server.webPort = webPortOverride;
  const hostOverride = process.env['AI_OFFICE_HOST'];
  if (hostOverride) _config.server.host = hostOverride;
  if (_bootHost === undefined) _bootHost = _config.server.host;

  // Ensure subdirectories exist
  for (const sub of ['hooks', 'backups', 'logs']) {
    fs.mkdirSync(path.join(dataDir, sub), { recursive: true });
  }

  return _config;
}

/** Update claude.* settings in config.yaml, keeping every other key. */
export function updateClaudeConfig(patch: { terminalModel?: string; oneshotModel?: string }): AppConfig {
  const configPath = path.join(getDataDir(), 'config.yaml');
  const raw = fs.existsSync(configPath)
    ? ((parseYaml(fs.readFileSync(configPath, 'utf-8')) as Record<string, unknown>) ?? {})
    : {};
  const claude = { ...((raw['claude'] as Record<string, unknown> | undefined) ?? {}) };
  if (patch.terminalModel !== undefined) claude['terminalModel'] = patch.terminalModel;
  if (patch.oneshotModel !== undefined) claude['oneshotModel'] = patch.oneshotModel;
  raw['claude'] = claude;
  const next = AppConfigSchema.parse(raw);
  fs.writeFileSync(configPath, stringifyYaml(raw), 'utf-8');
  _config = next;
  return next;
}

/** Host the running server was started with (config changes need a restart). */
let _bootHost: string | undefined;
export function getBootHost(): string {
  return _bootHost ?? loadConfig().server.host;
}

/** Save server.host in config.yaml. Takes effect after a restart. */
export function updateServerHost(host: string): AppConfig {
  const configPath = path.join(getDataDir(), 'config.yaml');
  const raw = fs.existsSync(configPath)
    ? ((parseYaml(fs.readFileSync(configPath, 'utf-8')) as Record<string, unknown>) ?? {})
    : {};
  const server = { ...((raw['server'] as Record<string, unknown> | undefined) ?? {}) };
  server['host'] = host;
  raw['server'] = server;
  AppConfigSchema.parse(raw);
  fs.writeFileSync(configPath, stringifyYaml(raw), 'utf-8');
  const cur = loadConfig();
  // Keep the running value in memory; only the file changes.
  return { ...cur, server: { ...cur.server } };
}

/** Host saved in config.yaml (may differ from the running host until restart). */
export function savedServerHost(): string {
  const configPath = path.join(getDataDir(), 'config.yaml');
  if (!fs.existsSync(configPath)) return '127.0.0.1';
  const raw = (parseYaml(fs.readFileSync(configPath, 'utf-8')) as Record<string, unknown>) ?? {};
  const server = (raw['server'] as Record<string, unknown> | undefined) ?? {};
  return typeof server['host'] === 'string' ? server['host'] : '127.0.0.1';
}

export function resetConfig(): void {
  _config = undefined;
  _dataDir = undefined;
  _bootHost = undefined;
}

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

export function resetConfig(): void {
  _config = undefined;
  _dataDir = undefined;
}

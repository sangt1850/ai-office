// Start an isolated AI Office server for E2E tests (fresh data dir, fake claude).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, 'e2e', '.data', 'server');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

const live = process.env.E2E_LIVE === '1';
const fakeTty = path.join(root, 'tools', 'fake-claude', 'src', 'tty.mjs');
const env = {
  ...process.env,
  AI_OFFICE_DATA_DIR: dataDir,
  AI_OFFICE_PORT: process.env.E2E_API_PORT ?? '4100',
  // Faster host samples so ops screens and alerts update quickly in tests
  AIOFFICE_OPS_INTERVAL_MS: '500',
  AIOFFICE_LOG_POLL_MS: '300',
};
if (live) {
  // Real claude: cheap model, and ask for permissions so prompts can be tested
  fs.writeFileSync(path.join(dataDir, 'config.yaml'), [
    'claude:',
    '  terminalModel: haiku',
    '  extraArgs:',
    '    - --permission-mode',
    '    - default',
    '',
  ].join('\n'));
}
if (!live) {
  env.CLAUDE_BIN = `"${process.execPath}" "${fakeTty}"`;
  // Never touch the developer's real ~/.claude in fake mode
  const cfg = path.join(root, 'e2e', '.data', 'claude-config');
  fs.rmSync(cfg, { recursive: true, force: true });
  fs.mkdirSync(cfg, { recursive: true });
  env.CLAUDE_CONFIG_DIR = cfg;
  env.AIOFFICE_FAKE_ASSIST = '1';
}

const child = spawn(process.execPath, ['--import', 'tsx/esm', 'src/index.ts'], {
  cwd: path.join(root, 'packages', 'server'),
  env,
  stdio: 'inherit',
});
const stop = () => { try { child.kill(); } catch { /* gone */ } };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', stop);
child.on('exit', (code, signal) => { console.error('[start-server] server exited code=' + code + ' signal=' + signal); process.exit(code ?? 0); });

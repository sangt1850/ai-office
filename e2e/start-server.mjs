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

// Skill store lives in the repo by default; E2E uses its own folder so the real skill-store/ is never touched
const skillStore = path.join(root, 'e2e', '.data', 'skill-store');
fs.rmSync(skillStore, { recursive: true, force: true });
env.AI_OFFICE_SKILL_STORE = skillStore;

// Git account discovery reads a fixture "home", never the developer's real ~/.git-credentials or ~/.ssh
const fakeHome = path.join(root, 'e2e', '.data', 'fake-home');
fs.rmSync(fakeHome, { recursive: true, force: true });
fs.mkdirSync(path.join(fakeHome, '.ssh'), { recursive: true });
fs.writeFileSync(path.join(fakeHome, '.git-credentials'), 'https://e2euser:SECRETTOKEN123@git.corp.test\n');
fs.writeFileSync(path.join(fakeHome, '.ssh', 'id_e2e'), 'x');
fs.writeFileSync(path.join(fakeHome, '.ssh', 'id_e2e.pub'), 'x');
env.AIOFFICE_GIT_DISCOVER_HOME = fakeHome;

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

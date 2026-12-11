import { defineConfig } from '@playwright/test';

const API = process.env['E2E_API_PORT'] ?? '4100';
const WEB = process.env['E2E_WEB_PORT'] ?? '5180';
const live = process.env['E2E_LIVE'] === '1';

export default defineConfig({
  testDir: './e2e',
  testMatch: live ? /.*\.live\.spec\.ts/ : /^(?!.*\.live\.spec\.ts$).*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  timeout: live ? 240_000 : 45_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  webServer: [
    {
      command: 'node e2e/start-server.mjs',
      stdout: 'pipe',
      url: `http://127.0.0.1:${API}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { E2E_API_PORT: API, AIOFFICE_WEB_PORT: WEB, ...(live ? { E2E_LIVE: '1' } : {}) },
    },
    {
      command: `pnpm --filter web exec vite --port ${WEB} --strictPort`,
      url: `http://localhost:${WEB}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { AIOFFICE_API_PORT: API, AIOFFICE_WEB_PORT: WEB },
    },
  ],
});

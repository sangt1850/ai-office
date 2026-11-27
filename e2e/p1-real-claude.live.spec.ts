import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { API, createProject, deleteAllProjects, spyNotifications, notes, xterm, typeInTerminal } from './helpers';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

test('real claude: hooks drive status, permission prompt notifies, transcript is saved', async ({ page, request, context }) => {
  await context.grantPermissions(['notifications']);
  await spyNotifications(page);
  const p = await createProject(request, '실제클로드');
  const other = await createProject(request, '다른프로젝트', { statusHook: false });
  void other;
  await page.goto('/');
  await page.getByTestId('project-실제클로드').click();
  const proj = page.getByTestId('project-실제클로드');

  // Trust prompt for a new folder, then the input box
  await expect(xterm(page)).toContainText(/trust|Claude Code|>/i, { timeout: 60_000 });
  if (/trust/i.test(await xterm(page).innerText())) {
    await page.locator('.xterm-screen').locator('visible=true').first().click();
    await page.keyboard.press('Enter');
  }
  await expect(proj).toHaveAttribute('data-state', 'idle', { timeout: 60_000 });
  const text0 = await xterm(page).innerText();
  expect(text0).not.toContain('Transcript saving is off');

  // A simple turn: working → done (seen → idle while visible)
  await typeInTerminal(page, 'Reply with exactly: PONG');
  await page.waitForTimeout(1000);
  await page.keyboard.press('Enter');
  await expect(proj).toHaveAttribute('data-state', 'working', { timeout: 30_000 });
  await expect(xterm(page)).toContainText('PONG', { timeout: 90_000 });
  await expect(proj).toHaveAttribute('data-state', 'idle', { timeout: 30_000 });

  // Permission prompt while looking at another project → waiting + notification
  await typeInTerminal(page, 'Use the WebFetch tool to fetch https://example.com and tell me the page title');
  await page.waitForTimeout(1000);
  await page.keyboard.press('Enter');
  await expect(proj).toHaveAttribute('data-state', 'working', { timeout: 30_000 });
  await page.getByTestId('project-다른프로젝트').click();
  await expect(proj).toHaveAttribute('data-state', 'waiting', { timeout: 120_000 });
  await expect(proj).toContainText('권한대기');
  await expect.poll(async () => (await notes(page)).map((n) => n.title), { timeout: 10_000 }).toContain('실제클로드: 권한을 기다립니다');

  // Go back and deny with Escape → Claude stops → done → seen → idle
  await page.getByTestId('toast').filter({ hasText: '실제클로드' }).getByRole('button', { name: '보기' }).click();
  await page.locator('.xterm-screen').locator('visible=true').first().click();
  await page.keyboard.press('Escape');
  await expect(proj).toHaveAttribute('data-state', /idle|done/, { timeout: 90_000 });

  // Transcript saved and listed in the resume dialog
  await page.getByRole('button', { name: '이전 세션 재개' }).first().click();
  await expect(page.getByTestId('resume-item').first()).toContainText('PONG', { timeout: 15_000 });
  await expect(page.getByTestId('resume-item').first()).toContainText('열린 터미널에서 실행 중');
  await page.keyboard.press('Escape');

  // Hook events were recorded
  const st = await (await request.get(`${API}/api/terminals/status`)).json() as Array<{ projectId: string; sessionId: string | null }>;
  expect(st.find((s) => s.projectId === p.id)?.sessionId).toMatch(/^[0-9a-f-]{36}$/);
  expect(fs.readFileSync(path.join(p.rootPath, '.claude', 'settings.local.json'), 'utf-8')).toContain('aioffice:status-report');
});

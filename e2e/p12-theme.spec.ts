import { test, expect } from '@playwright/test';
import { createProject, deleteAllProjects } from './helpers';

const xterm = (page: import('@playwright/test').Page) => page.locator('.xterm').first();
const rootVar = (page: import('@playwright/test').Page, name: string) =>
  page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
const bodyBg = (page: import('@playwright/test').Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test.beforeEach(async ({ request }) => { await deleteAllProjects(request); });

test('theme: app mode, accent and terminal color persist and apply live', async ({ page, request }) => {
  await createProject(request, '테마테스트');
  await page.goto('/');
  await page.getByTestId('project-테마테스트').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  const darkBg = await bodyBg(page);
  expect(await rootVar(page, '--term-bg')).toBe('#0c0c0e');

  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('tab', { name: '화면 테마' }).click();
  await expect(page.getByTestId('appearance-settings')).toBeVisible();
  await expect(page.getByTestId('theme-mode-dark')).toHaveAttribute('aria-checked', 'true');

  // light mode flips the whole UI and the terminal follows ('화면 테마 따라가기' default)
  await page.getByTestId('theme-mode-light').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await bodyBg(page)).not.toBe(darkBg);
  expect(await rootVar(page, '--term-bg')).toBe('#ffffff');
  const lightPanel = await page.locator('main').evaluate((el) => getComputedStyle(el.firstElementChild ?? el).backgroundColor);

  // back to dark restores every palette shade, not just the canvas
  await page.getByTestId('theme-mode-dark').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await bodyBg(page)).toBe(darkBg);
  expect(await rootVar(page, '--color-zinc-900')).toBe('');
  expect(await page.locator('main').evaluate((el) => getComputedStyle(el.firstElementChild ?? el).backgroundColor)).not.toBe(lightPanel);
  await page.getByTestId('theme-mode-light').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // accent swaps the violet scale (500 stays the same in both modes)
  await page.getByTestId('theme-accent-emerald').click();
  await expect(page.getByTestId('theme-accent-emerald')).toHaveAttribute('aria-checked', 'true');
  expect(await rootVar(page, '--color-violet-500')).toContain('162.48');

  // terminal tab: pick a preset → preview + css var change
  await page.getByRole('tab', { name: '터미널 모양' }).click();
  await page.getByTestId('terminal-theme-select').selectOption('dracula');
  expect(await rootVar(page, '--term-bg')).toBe('#282a36');
  await expect(page.getByTestId('terminal-preview')).toHaveCSS('background-color', 'rgb(40, 42, 54)');

  // reload keeps everything (localStorage), no flash: attribute is set before render
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await rootVar(page, '--term-bg')).toBe('#282a36');
  expect(await rootVar(page, '--color-violet-500')).toContain('162.48');

  // the live xterm picked the preset background
  await page.getByTestId('project-테마테스트').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  await expect(page.getByTestId('terminal-frame').filter({ visible: true })).toHaveCSS('background-color', 'rgb(40, 42, 54)');

  // changing the terminal theme while a terminal is open applies live
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('tab', { name: '터미널 모양' }).click();
  await page.getByTestId('terminal-theme-select').selectOption('auto');
  expect(await rootVar(page, '--term-bg')).toBe('#ffffff');

  // back to dark/violet
  await page.getByRole('tab', { name: '화면 테마' }).click();
  await page.getByTestId('theme-mode-dark').click();
  await page.getByTestId('theme-accent-violet').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await bodyBg(page)).toBe(darkBg);
  expect(await rootVar(page, '--term-bg')).toBe('#0c0c0e');
});

test('theme: system mode follows the OS color scheme', async ({ page, request }) => {
  await createProject(request, '시스템테마');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('tab', { name: '화면 테마' }).click();
  await page.getByTestId('theme-mode-system').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('theme-mode-dark').click();
});

test('theme: light mode screenshots of main screens', async ({ page, request }) => {
  await createProject(request, '라이트');
  await page.goto('/');
  await page.getByRole('button', { name: '설정' }).first().click();
  await page.getByRole('tab', { name: '화면 테마' }).click();
  await page.getByTestId('theme-mode-light').click();
  await page.screenshot({ path: 'test-results/theme-light-settings.png' });
  await page.getByRole('tab', { name: '터미널 모양' }).click();
  await page.getByTestId('terminal-theme-select').selectOption('solarized-light');
  await page.screenshot({ path: 'test-results/theme-light-terminal-settings.png' });
  await page.getByRole('button', { name: '운영' }).first().click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/theme-light-ops.png' });
  await page.getByRole('button', { name: '하네스' }).first().click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/theme-light-harness.png' });
  await page.getByRole('button', { name: '설정' }).first().click();
  await page.getByRole('tab', { name: '화면 테마' }).click();
  await page.getByTestId('theme-mode-dark').click();
  await page.getByRole('tab', { name: '터미널 모양' }).click();
  await page.getByTestId('terminal-theme-select').selectOption('auto');
});

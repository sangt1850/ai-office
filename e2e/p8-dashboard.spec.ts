import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { API, createProject, deleteAllProjects } from './helpers';

test.beforeAll(async ({ request }) => {
  await deleteAllProjects(request);
});

test.afterAll(async ({ request }) => {
  await request.put(`${API}/api/ops/alert-rules`, { data: { cpuPct: 90, cpuMin: 3, memPct: 90, memMin: 2, swapPct: 50, tempC: 85, diskFreePct: 10 } });
});

test('dashboard: host cards, project table, top processes, sidebar metrics', async ({ page, request }) => {
  const p = await createProject(request, '운영대시');
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: '사이드바' });
  await expect(nav.getByTestId('sidebar-metrics')).toContainText('CPU');
  await nav.getByRole('button', { name: '대시보드' }).click();
  const dash = page.getByTestId('dashboard');
  await expect(dash.getByRole('heading', { name: '대시보드' })).toBeVisible();
  await expect(dash.getByTestId('card-cpu')).toContainText('%');
  await expect(dash.getByTestId('card-mem')).toContainText('/');
  await expect(dash.getByTestId('card-disk')).toContainText('남은 공간');
  await expect(dash.getByTestId('card-app')).toContainText('메모리');
  await expect(dash.getByTestId('alerts-none')).toBeVisible();
  const table = dash.getByTestId('project-ops-table');
  await expect(table).toContainText('운영대시');
  await expect(table).toContainText(p.rootPath);
  // Watching the dashboard makes the server collect processes
  await expect(dash.getByTestId('top-processes').locator('tbody tr')).toHaveCount(5, { timeout: 30_000 });
  await expect(table.locator('tbody tr').first()).not.toContainText('측정 중');
  // Sidebar metrics go to the dashboard; project name opens the project
  await table.getByRole('button', { name: '운영대시' }).click();
  await expect(page.getByRole('tab', { name: /터미널/ })).toBeVisible();
  await nav.getByTestId('sidebar-metrics').click();
  await expect(dash).toBeVisible();
  await dash.getByRole('button', { name: '전체 프로세스 보기 →' }).click();
  await expect(page.getByTestId('system-view')).toBeVisible();
});

test('system: trends, process search and sort, disks, folder sizes, alert rules', async ({ page, request }) => {
  const p = await createProject(request, '디스크');
  fs.mkdirSync(path.join(p.rootPath, 'web', 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(p.rootPath, 'web', 'node_modules', 'pkg', 'index.js'), 'x'.repeat(20_000));
  await page.goto('/');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '시스템' }).click();
  const sys = page.getByTestId('system-view');

  // Trends: 24h range explains when minute data is missing
  await sys.getByRole('button', { name: '24시간' }).click();
  await expect(sys.getByRole('button', { name: '24시간' })).toHaveAttribute('aria-pressed', 'true');
  await sys.getByRole('button', { name: '1시간' }).click();

  // Processes: search and sort
  const rows = sys.getByTestId('process-row');
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  await sys.getByLabel('프로세스 검색').fill('AI Office 서버');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('node');
  await sys.getByLabel('프로세스 검색').fill('');
  await sys.getByLabel('정렬').selectOption('rss');
  await expect(rows.first()).toBeVisible();

  // Disks and folder sizes
  await sys.getByRole('tab', { name: '디스크' }).click();
  await expect(sys.getByTestId('disk-list')).toContainText('%');
  await sys.getByRole('button', { name: '폴더 크기 계산' }).click();
  const results = sys.getByTestId('scan-results');
  await expect(results).toContainText('디스크', { timeout: 30_000 });
  await expect(sys.getByRole('button', { name: '폴더 크기 계산' })).toBeEnabled({ timeout: 30_000 });
  await results.getByRole('button', { name: /^▸ 디스크/ }).click();
  const bd = sys.getByTestId('breakdown');
  await expect(bd).toContainText('web/node_modules');
  await expect(bd).toContainText('pnpm install');

  // Alert rules → overload alert → toast → resolved
  await sys.getByRole('tab', { name: '경고 기준' }).click();
  await sys.getByLabel('메모리 사용률').fill('500');
  await sys.getByRole('button', { name: '저장' }).click();
  await expect(sys.getByRole('alert')).toContainText('범위');
  await sys.getByLabel('메모리 사용률').fill('0');
  await sys.getByLabel('메모리 지속 시간').fill('0');
  await sys.getByRole('button', { name: '저장' }).click();
  await expect(sys.getByRole('status')).toContainText('저장했습니다');
  const toast = page.getByTestId('toast').filter({ hasText: '운영 경고' });
  await expect(toast).toContainText('메모리');
  await toast.getByRole('button', { name: '보기' }).click();
  await expect(page.getByTestId('alerts')).toContainText('메모리');

  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '시스템' }).click();
  await sys.getByRole('tab', { name: '경고 기준' }).click();
  await sys.getByLabel('메모리 사용률').fill('90');
  await sys.getByLabel('메모리 지속 시간').fill('2');
  await sys.getByRole('button', { name: '저장' }).click();
  await expect(page.getByTestId('toast').filter({ hasText: '경고 해소' })).toBeVisible();
});

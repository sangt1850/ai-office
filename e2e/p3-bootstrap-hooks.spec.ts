import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { API, createProject, deleteAllProjects, makeProjectDir } from './helpers';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

function monorepo(dir: string) {
  for (const [name, deps] of [['api', { fastify: '1' }], ['web', { vue: '3' }]] as const) {
    fs.mkdirSync(path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, name, 'package.json'), JSON.stringify({ name, scripts: { test: 'vitest', lint: 'eslint .', typecheck: 'tsc' }, dependencies: deps }));
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'root', scripts: { test: 'pnpm -r test', typecheck: 'pnpm -r typecheck' } }));
  fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - api\n  - web\n');
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), '');
}

test('register → Bootstrap: scan, choose files, Claude polish, apply, done', async ({ page }) => {
  const dir = makeProjectDir('boot');
  monorepo(dir);
  await page.goto('/');
  await page.getByLabel('프로젝트 경로').fill(dir);
  await expect(page.getByText('하네스 기본 쓰기 위치')).toBeVisible();
  await page.getByRole('radio', { name: /팀 · CLAUDE.md/ }).check();
  await page.getByRole('button', { name: '등록 후 Bootstrap' }).click();

  await expect(page.getByRole('heading', { name: 'Bootstrap · 기본 하네스 만들기' })).toBeVisible();
  await expect(page.getByTestId('bootstrap-scan')).toContainText('api');
  await expect(page.getByTestId('bootstrap-scan')).toContainText('vue');
  const filesList = page.getByTestId('bootstrap-file');
  // no per-app agents any more: CLAUDE.md + deny rules only
  await expect(filesList).toHaveCount(2);
  await expect(filesList.nth(0)).toContainText('CLAUDE.md');
  await expect(page.getByTestId('bootstrap-preview')).toContainText('## 명령');
  await expect(page.getByText('.claude/agents')).toHaveCount(0);

  await filesList.nth(1).click();
  await expect(page.getByTestId('bootstrap-preview')).toContainText('Bash(git push:*)');
  await page.getByLabel('.claude/settings.local.json 포함').uncheck();
  await expect(page.getByRole('button', { name: '선택한 1개 파일 적용' })).toBeEnabled();

  await filesList.nth(0).click();
  await page.getByRole('button', { name: 'Claude에게 수정 요청' }).click();
  await page.getByTestId('assist-panel').getByLabel('요청 입력').fill('규칙에 커밋은 영어로 추가');
  await page.getByTestId('assist-panel').getByRole('button', { name: '보내기' }).click();
  await expect(page.getByText('Claude가 다듬음')).toBeVisible();
  await expect(page.getByTestId('bootstrap-preview')).toContainText('(Claude) 규칙에 커밋은 영어로 추가');

  await page.getByRole('button', { name: '선택한 1개 파일 적용' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('diff-file')).toHaveCount(1);
  await expect(dialog.getByRole('note')).toContainText('커밋 대상');
  await dialog.getByRole('button', { name: '적용' }).click();
  await expect(page.getByTestId('bootstrap-done')).toBeVisible();

  expect(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf-8')).toContain('(Claude) 규칙에 커밋은 영어로 추가');
  expect(fs.existsSync(path.join(dir, '.claude', 'agents'))).toBe(false);
  // deny rules were unchecked; the status hook (installed at registration) is still there
  const local = JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf-8'));
  expect(local.permissions?.deny ?? []).not.toContain('Bash(git push:*)');
  expect(JSON.stringify(local.hooks)).toContain('aioffice:status-report');

  await page.getByRole('button', { name: '훅 라이브러리로' }).click();
  await expect(page.getByTestId('hook-card-guard-dangerous')).toBeVisible();
  await page.getByTestId('harness-nav-history').click();
  await expect(page.getByTestId('history-item').first()).toContainText('Bootstrap');

  await page.getByTestId('harness-nav-overview').click();
  await page.getByRole('button', { name: 'Bootstrap' }).click();
  await expect(page.getByTestId('bootstrap-file')).toHaveCount(1);
  await expect(page.getByTestId('bootstrap-file')).toContainText('settings.local.json');
  await page.getByRole('button', { name: '취소' }).click();
  await expect(page.getByRole('heading', { name: '하네스 개요' })).toBeVisible();
});

test('hook library: toggle guards, configure test gate command, fired count, custom hooks table', async ({ page, request }) => {
  const p = await createProject(request, '훅테스트');
  monorepo(p.rootPath);
  const localPath = path.join(p.rootPath, '.claude', 'settings.local.json');
  const local = JSON.parse(fs.readFileSync(localPath, 'utf-8'));
  local.hooks.Stop.push({ hooks: [{ type: 'command', command: 'say done' }] });
  fs.writeFileSync(localPath, JSON.stringify(local, null, 2));

  await page.goto('/');
  await page.getByTestId('project-훅테스트').click();
  await page.getByRole('tab', { name: '하네스' }).click();
  await page.getByTestId('harness-nav-hooks').click();
  await expect(page.getByTestId('hook-card-status')).toContainText('켜짐 (잠김)');
  await expect(page.getByTestId('hook-row')).toContainText('say done');

  const guard = page.getByTestId('hook-card-guard-dangerous');
  await guard.getByRole('switch').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('aioffice:guard-dangerous').first()).toBeVisible();
  await expect(dialog.getByTestId('apply-note')).toContainText('바로 반영');
  await dialog.getByRole('button', { name: '적용' }).click();
  await expect(guard.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  let saved = fs.readFileSync(localPath, 'utf-8');
  expect(saved).toContain('aioffice:guard-dangerous');
  expect(saved).toContain('say done');

  const terms = await (await request.get(`${API}/api/projects/${p.id}/terminals`)).json() as Array<{ ptyId: string }>;
  await request.post(`${API}/api/hooks/library`, { data: { terminalId: terms[0]?.ptyId ?? 't', projectId: p.id, hookId: 'guard-dangerous', detail: 'git push' } });
  await expect(page.getByTestId('hook-fired-guard-dangerous')).toContainText('총 1회');

  const gate = page.getByTestId('hook-card-test-gate');
  await expect(gate.getByLabel('테스트 게이트 명령')).toHaveValue('pnpm test');
  await gate.getByLabel('테스트 게이트 명령').fill('pnpm -r test --bail');
  await gate.getByRole('switch').click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect(gate.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  const status = async () => (await (await request.get(`${API}/api/projects/${p.id}/hook-library`)).json() as Array<{ id: string; command: string; installed: boolean }>).find((h) => h.id === 'test-gate')!;
  expect((await status()).command).toBe('pnpm -r test --bail');
  await gate.getByLabel('테스트 게이트 명령').fill('pnpm test');
  await gate.getByRole('button', { name: '명령 바꾸기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(async () => (await status()).command).toBe('pnpm test');
  await gate.getByRole('switch').click();
  await page.getByRole('dialog').getByRole('button', { name: '끄기' }).click();
  await expect(gate.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  expect((await status()).installed).toBe(false);

  const auto = page.getByTestId('hook-card-auto-check');
  await expect(auto.getByLabel('자동 검사 확장자')).toHaveValue('ts,tsx,vue');
  await auto.getByLabel('자동 검사 명령').fill('');
  await auto.getByRole('switch').click();
  await expect(page.getByRole('alert')).toContainText('명령');
  await auto.getByLabel('자동 검사 명령').fill('pnpm typecheck');
  await auto.getByRole('switch').click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect(auto.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  saved = fs.readFileSync(localPath, 'utf-8');
  expect(saved).toContain('aioffice:auto-check ts,tsx,vue -- b64:');

  await guard.getByRole('switch').click();
  await page.getByRole('dialog').getByRole('button', { name: '끄기' }).click();
  await expect(guard.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  expect(fs.readFileSync(localPath, 'utf-8')).not.toContain('aioffice:guard-dangerous');
});

test('bootstrap on a project that already has a harness offers nothing', async ({ page, request }) => {
  const p = await createProject(request, '이미있음');
  fs.writeFileSync(path.join(p.rootPath, 'CLAUDE.md'), '# x\n');
  const local = path.join(p.rootPath, '.claude', 'settings.local.json');
  const j = JSON.parse(fs.readFileSync(local, 'utf-8'));
  j.permissions = { deny: ['Read(./.env)', 'Read(./.env.*)', 'Read(./**/*.pem)', 'Read(./**/*.key)', 'Bash(git push:*)'] };
  fs.writeFileSync(local, JSON.stringify(j, null, 2));
  await page.goto('/');
  await page.getByTestId('project-이미있음').click();
  await page.getByRole('tab', { name: '하네스' }).click();
  await page.getByRole('button', { name: 'Bootstrap' }).click();
  await expect(page.getByTestId('bootstrap-empty')).toBeVisible();
  await expect(page.getByRole('button', { name: '선택한 0개 파일 적용' })).toBeDisabled();
});

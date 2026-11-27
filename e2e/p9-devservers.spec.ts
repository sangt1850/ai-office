import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { API, ROOT, createProject, deleteAllProjects } from './helpers';

const FAKE = path.join(ROOT, 'fixtures', 'ops', 'fake-devserver.mjs').replace(/\\/g, '/');

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

test.beforeAll(async ({ request }) => {
  await deleteAllProjects(request);
});

test.afterAll(async ({ request }) => {
  const list = (await (await request.get(`${API}/api/ops/devservers`)).json()).profiles as { id: string }[];
  for (const p of list) await request.delete(`${API}/api/ops/devservers/${p.id}`);
});

test('dev servers: suggest, add, start, output, conflict, kill-and-start, ports, protection, edit, delete', async ({ page, request }) => {
  test.setTimeout(120_000);
  const proj = await createProject(request, '개발서버');
  fs.mkdirSync(path.join(proj.rootPath, 'web'), { recursive: true });
  fs.writeFileSync(path.join(proj.rootPath, 'web', 'package.json'), JSON.stringify({ scripts: { dev: 'vite --port 5999' }, devDependencies: { vite: '^6' } }));
  const port = await freePort();
  const cmd = `node "${FAKE}" ${port}`;

  await page.goto('/');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '개발 서버·포트' }).click();
  const view = page.getByTestId('devservers-view');
  await expect(view.getByText('실행 프로필이 없습니다')).toBeVisible();

  // Add with a suggestion, then adjust
  await view.getByRole('button', { name: '+ 실행 프로필' }).click();
  const form = view.getByTestId('profile-form');
  await form.getByTestId('suggestions').getByRole('button', { name: /web · node :5999/ }).click();
  await expect(form.getByLabel('명령')).toHaveValue('npm run dev');
  await expect(form.getByLabel('포트')).toHaveValue('5999');
  await form.getByLabel('이름').fill('가짜 서버');
  await form.getByLabel('실행 폴더').fill('');
  await form.getByLabel('명령').fill(cmd);
  await form.getByLabel('포트').fill(String(port));
  await form.getByLabel('환경 변수').fill('BAD LINE');
  await form.getByRole('button', { name: '저장' }).click();
  await expect(form.getByRole('alert')).toContainText('KEY=VALUE');
  await form.getByLabel('환경 변수').fill('FAKE_MODE=1');
  await form.getByRole('button', { name: '저장' }).click();
  const row = view.getByTestId('profile-row').filter({ hasText: '가짜 서버' });
  await expect(row.getByTestId('profile-state')).toHaveText('중지');

  // Start → running (port detected) → output
  await row.getByRole('button', { name: '시작' }).click();
  await expect(row.getByTestId('profile-state')).toHaveText('실행 중', { timeout: 20_000 });
  await expect(row.getByTestId('devserver-output')).toContainText(`listening on ${port}`);
  await expect(row.getByTestId('devserver-output')).toContainText('한글 출력');

  // Dashboard shows it
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '대시보드' }).click();
  await expect(page.getByTestId('project-ops-table')).toContainText('1/1 실행');
  await page.getByTestId('project-ops-table').getByRole('button', { name: /1\/1 실행/ }).click();

  // Second profile on the same port → conflict dialog → cancel
  await view.getByRole('button', { name: '+ 실행 프로필' }).click();
  await form.getByLabel('이름').fill('같은 포트');
  await form.getByLabel('명령').fill(cmd);
  await form.getByLabel('포트').fill(String(port));
  await form.getByRole('button', { name: '저장' }).click();
  const row2 = view.getByTestId('profile-row').filter({ hasText: '같은 포트' });
  await row2.getByRole('button', { name: '시작' }).click();
  const dialog = page.getByRole('dialog', { name: '포트가 이미 사용 중입니다' });
  await expect(dialog.getByTestId('conflict-owner')).toContainText('개발서버');
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(dialog).toHaveCount(0);

  // Ports tab: our port is attributed, the app server is protected, kill ours
  await view.getByRole('tab', { name: '포트' }).click();
  const ports = view.getByTestId('ports-tab');
  await expect(ports.getByTestId('ports-table')).toBeVisible({ timeout: 20_000 });
  const apiPort = new URL(API).port;
  await ports.getByLabel('포트 검색').fill(apiPort);
  await expect(ports.getByTestId('port-row').filter({ hasText: apiPort }).first()).toContainText('보호됨');
  await ports.getByLabel('포트 검색').fill(String(port));
  const portRow = ports.getByTestId('port-row').first();
  await expect(portRow).toContainText('개발서버 · 개발 서버 가짜 서버');
  await portRow.getByRole('button', { name: '종료' }).click();
  const kill = page.getByRole('dialog', { name: `포트 ${port} 프로세스 종료` });
  await kill.getByRole('button', { name: '종료' }).click();
  await expect(ports.getByRole('status')).toContainText('종료했습니다', { timeout: 15_000 });

  // Back to servers: the killed one is no longer running; start it again, then kill-and-start the other
  await view.getByRole('tab', { name: '개발 서버' }).click();
  await expect(row.getByTestId('profile-state')).not.toHaveText('실행 중', { timeout: 10_000 });
  await row.getByRole('button', { name: '시작' }).click();
  await expect(row.getByTestId('profile-state')).toHaveText('실행 중', { timeout: 20_000 });
  await row2.getByRole('button', { name: '시작' }).click();
  await dialog.getByRole('button', { name: '그 프로세스 종료 후 시작' }).click();
  await expect(row2.getByTestId('profile-state')).toHaveText('실행 중', { timeout: 20_000 });
  await expect(row.getByTestId('profile-state')).not.toHaveText('실행 중');

  // Stop, edit, delete
  await row2.getByRole('button', { name: '중지' }).click();
  await expect(row2.getByTestId('profile-state')).toHaveText('중지', { timeout: 15_000 });
  await row2.getByRole('button', { name: '편집' }).click();
  await form.getByLabel('이름').fill('이름 바꿈');
  await form.getByRole('button', { name: '저장' }).click();
  const renamed = view.getByTestId('profile-row').filter({ hasText: '이름 바꿈' });
  await renamed.getByRole('button', { name: '삭제' }).click();
  await page.getByRole('dialog', { name: '실행 프로필 삭제' }).getByRole('button', { name: '삭제' }).click();
  await expect(view.getByTestId('profile-row')).toHaveCount(1);
});

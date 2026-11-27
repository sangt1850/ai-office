import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { API, createProject, deleteAllProjects, makeProjectDir } from './helpers';

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: GIT_ENV, stdio: 'pipe' });

let server: http.Server | null = null;
function startServer(port = 0): Promise<number> {
  return new Promise((resolve) => {
    server = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":"UP"}'); });
    server.listen(port, '127.0.0.1', () => resolve((server!.address() as { port: number }).port));
  });
}
function stopServer(): Promise<void> {
  return new Promise((resolve) => { if (!server) { resolve(); return; } server.closeAllConnections(); server.close(() => resolve()); server = null; });
}

test.beforeAll(async ({ request }) => {
  await deleteAllProjects(request);
});
test.afterAll(async ({ request }) => {
  await stopServer();
  const probes = (await (await request.get(`${API}/api/ops/probes`)).json()).probes as { id: string }[];
  for (const p of probes) await request.delete(`${API}/api/ops/probes/${p.id}`);
  const profiles = (await (await request.get(`${API}/api/ops/devservers`)).json()).profiles as { id: string }[];
  for (const p of profiles) await request.delete(`${API}/api/ops/devservers/${p.id}`);
});

test('health checks: suggestion, up, down alert, recovery, pause, edit, delete, dashboard', async ({ page, request }) => {
  test.setTimeout(90_000);
  const proj = await createProject(request, '헬스');
  fs.writeFileSync(path.join(proj.rootPath, 'pom.xml'), '<artifactId>spring-boot-starter-actuator</artifactId>');
  const port = await startServer();
  await request.post(`${API}/api/ops/devservers`, { data: { projectId: proj.id, name: 'api', cwd: '.', command: 'x', port } });

  await page.goto('/');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '헬스체크' }).click();
  const view = page.getByTestId('probes-view');
  await view.getByTestId('probe-suggestions').getByRole('button', { name: new RegExp(`api · http://127.0.0.1:${port}/actuator/health`) }).click();
  const form = view.getByTestId('probe-form');
  await expect(form.getByLabel('URL')).toHaveValue(`http://127.0.0.1:${port}/actuator/health`);
  await expect(form.getByLabel('키워드')).toHaveValue('"UP"');
  await form.getByLabel('URL').fill('ftp://nope');
  await form.getByRole('button', { name: '저장' }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByLabel('URL').fill(`http://127.0.0.1:${port}/actuator/health`);
  await form.getByRole('button', { name: '저장' }).click();
  const row = view.getByTestId('probe-row').filter({ hasText: 'api' });
  await expect(row.getByTestId('probe-state')).toHaveText('정상');

  // Server goes away → two failures → down + alert toast
  await stopServer();
  await row.getByRole('button', { name: '지금 확인' }).click();
  await expect(row.getByRole('button', { name: '지금 확인' })).toBeEnabled();
  await row.getByRole('button', { name: '지금 확인' }).click();
  await expect(row.getByTestId('probe-state')).toHaveText('다운');
  await expect(row.getByTestId('probe-error')).toContainText('연결 거부');
  await expect(page.getByTestId('toast').filter({ hasText: '운영 경고' })).toContainText('헬스체크 api 다운');

  // Dashboard shows the down state
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '대시보드' }).click();
  await expect(page.getByTestId('dash-probes')).toContainText('다운 1');
  await expect(page.getByTestId('alerts')).toContainText('헬스체크 api 다운');
  await page.getByTestId('dash-probes').click();

  // Back up → recovered
  await startServer(port);
  await row.getByRole('button', { name: '지금 확인' }).click();
  await expect(row.getByTestId('probe-state')).toHaveText('정상');
  await expect(page.getByTestId('toast').filter({ hasText: '경고 해소' })).toBeVisible();

  // Pause, edit, delete
  await row.getByRole('button', { name: '일시정지' }).click();
  await expect(row.getByTestId('probe-state')).toHaveText('일시정지');
  await row.getByRole('button', { name: '다시 켜기' }).click();
  await expect(row.getByTestId('probe-state')).toHaveText('정상');
  await row.getByRole('button', { name: '편집' }).click();
  await form.getByLabel('이름').fill('api 서버');
  await form.getByRole('button', { name: '저장' }).click();
  const renamed = view.getByTestId('probe-row').filter({ hasText: 'api 서버' });
  await expect(renamed).toBeVisible();
  await renamed.getByRole('button', { name: '삭제' }).click();
  await page.getByRole('dialog', { name: '헬스체크 삭제' }).getByRole('button', { name: '삭제' }).click();
  await expect(view.getByTestId('probe-row')).toHaveCount(0);
});

test('git overview: root and nested repos, changes, filter, only-dirty, fetch, dashboard', async ({ page, request }) => {
  test.setTimeout(90_000);
  const root = makeProjectDir('깃');
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, 'a.txt'), '1');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', '첫 커밋');
  // A bare remote so the branch has an upstream
  const remote = makeProjectDir('remote');
  git(remote, 'init', '-q', '--bare');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(root, 'b.txt'), 'local');
  git(root, 'add', 'b.txt');
  git(root, 'commit', '-q', '-m', '두 번째');
  fs.writeFileSync(path.join(root, 'a.txt'), 'changed');
  const sub = path.join(root, 'web-page');
  fs.mkdirSync(sub);
  git(sub, 'init', '-q', '-b', 'develop');
  fs.writeFileSync(path.join(root, '.gitignore'), 'web-page/\n');
  await createProject(request, '깃프로젝트', { dir: root });

  await page.goto('/');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: 'Git 현황' }).click();
  const view = page.getByTestId('git-view');
  const rows = view.getByTestId('git-row');
  await expect(rows).toHaveCount(2);
  const rootRow = rows.filter({ hasText: '첫 커밋' }).or(rows.filter({ hasText: '두 번째' }));
  await expect(rootRow).toContainText('main');
  await expect(rootRow).toContainText('↑1');
  await expect(rootRow.getByTestId('git-changes')).toContainText('수정 1');
  await expect(rootRow.getByTestId('git-changes')).toContainText('새 파일 1');
  const subRow = rows.filter({ hasText: 'web-page' });
  await expect(subRow).toContainText('develop');
  await expect(subRow).toContainText('원격 없음');
  await expect(subRow.getByRole('button', { name: 'fetch' })).toBeDisabled();
  // Remote (a local bare repo here → no provider/account) and who commits are written as
  await expect(rootRow.getByTestId('git-remote')).toContainText('원격 없음');
  await expect(subRow.getByTestId('git-identity')).toContainText('커밋 작성자');

  await view.getByRole('checkbox', { name: /변경·안 올린 커밋/ }).check();
  await expect(rows).toHaveCount(1);
  await view.getByRole('checkbox', { name: /변경·안 올린 커밋/ }).uncheck();
  await view.getByRole('button', { name: '깃프로젝트' }).click();
  await expect(rows).toHaveCount(2);

  await rootRow.getByRole('button', { name: 'fetch' }).click();
  await expect(view.getByRole('status')).toContainText('fetch 완료');

  // Committing outside shows up after refresh
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', '정리');
  await view.getByRole('button', { name: '새로고침' }).click();
  await expect(rows.filter({ hasText: '정리' }).getByTestId('git-changes')).toContainText('깨끗함');

  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '대시보드' }).click();
  await expect(page.getByTestId('dash-git')).toContainText('main');
  await expect(page.getByTestId('dash-git')).toContainText('↑2');
  await expect(page.getByTestId('dash-git')).toContainText('저장소 2');
});

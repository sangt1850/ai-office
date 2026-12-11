import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_CFG, ROOT, createProject, deleteAllProjects, openScreen, xterm } from './helpers';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

const SID = '11111111-2222-4333-8444-555555555555';

function installTranscript(rootPath: string) {
  const native = process.platform === 'win32' ? rootPath.replace(/\//g, '\\') : rootPath;
  const dir = path.join(CLAUDE_CFG, 'projects', native.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const text = fs.readFileSync(path.join(ROOT, 'fixtures', 'transcripts', 'sample.jsonl'), 'utf-8')
    .replace(/2026-11-26T01:00:/g, `${new Date().toISOString().slice(0, 13)}:00:`);
  fs.writeFileSync(path.join(dir, `${SID}.jsonl`), text);
}

test('map: sub-folder CLAUDE.md, no root CLAUDE.md → ask Claude in a new terminal', async ({ page, request }) => {
  const p = await createProject(request, '지도테스트');
  // a monorepo with CLAUDE.md only in its apps (like smbc BE/FE)
  for (const d of ['BE', 'FE']) {
    fs.mkdirSync(path.join(p.rootPath, d), { recursive: true });
    fs.writeFileSync(path.join(p.rootPath, d, 'CLAUDE.md'), `# ${d}\n- ${d} 규칙\n`);
  }
  fs.mkdirSync(path.join(p.rootPath, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(p.rootPath, 'node_modules', 'x', 'CLAUDE.md'), '# dep\n');

  await page.goto('/');
  await page.getByTestId('project-지도테스트').click();
  await page.getByRole('tab', { name: '하네스' }).click();
  await expect(page.getByRole('heading', { name: '하네스 지도' })).toBeVisible();
  const mem = page.getByTestId('map-memory-card');
  await expect(mem).toContainText('BE/CLAUDE.md');
  await expect(mem).toContainText('FE/CLAUDE.md');
  await expect(mem).not.toContainText('node_modules');
  await expect(mem).toContainText('폴더 작업 시');
  await expect(page.getByTestId('map-no-claude-md')).toContainText('하위 폴더 CLAUDE.md는 그 폴더를 다룰 때만 읽힙니다');

  // a sub-folder CLAUDE.md opens in the editor
  await mem.getByRole('button', { name: 'BE/CLAUDE.md 열기' }).click();
  await expect(page.getByTestId('harness-nav-memory')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('- BE 규칙').first()).toBeVisible();
  await page.getByTestId('harness-nav-overview').click();

  // ask Claude: the request goes to a file, a terminal starts with a one-line first message
  await page.getByTestId('map-no-claude-md').getByRole('button', { name: 'Claude로 만들기' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('ask-text')).toHaveValue(/루트 CLAUDE.md를 만들어줘/);
  await dialog.getByTestId('ask-open').click();
  await expect(page.getByRole('tab', { name: '터미널' })).toHaveAttribute('aria-selected', 'true');
  await expect(xterm(page)).toContainText('.aioffice/harness/ask-1.md', { timeout: 15_000 });
  const req = fs.readFileSync(path.join(p.rootPath, '.aioffice', 'harness', 'ask-1.md'), 'utf-8');
  expect(req).toContain('## 관련 파일\n- CLAUDE.md');

  // Claude (here: the test) writes the file in the terminal → the map shows it on the next load
  fs.writeFileSync(path.join(p.rootPath, 'CLAUDE.md'), '# 지도테스트\n- 루트 규칙\n');
  await page.getByRole('tab', { name: '하네스' }).click();
  await page.getByTestId('harness-nav-history').click();
  await page.getByTestId('harness-nav-overview').click();
  await expect(page.getByTestId('map-no-claude-md')).toHaveCount(0);
  await expect(page.getByTestId('map-tokens')).toContainText('토큰');
});

test('run log scene → open proposal → hand it to a terminal', async ({ page, request }) => {
  const p = await createProject(request, '장면테스트');
  installTranscript(p.rootPath);
  await page.goto('/');
  await page.getByTestId('project-장면테스트').click();
  await page.getByRole('tab', { name: '실행기록' }).click();
  await expect(page.getByTestId('run-title')).toHaveText('회원 탈퇴 기능 추가해줘');
  await page.getByTestId('run-mark').first().click();
  await expect(page.getByRole('status').filter({ hasText: '제안함에 넣었습니다' })).toBeVisible();
  await page.getByRole('button', { name: '제안함 보기' }).click();

  await expect(page.getByRole('heading', { name: '제안함' })).toBeVisible();
  const item = page.getByTestId('proposal-item').filter({ hasText: '실행기록에서 고른 장면' });
  await expect(item).toHaveCount(1);
  await expect(page.getByTestId('nav-badge-proposals')).toHaveText('1');
  await item.click();
  await expect(page.getByTestId('proposal-evidence')).toContainText('사용자: 회원 탈퇴 기능 추가해줘');
  await page.getByTestId('proposal-ask').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('제안의 근거');
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(dialog).toBeHidden();
});

test('my harness: account compare, skill share lives under the harness menu', async ({ page }) => {
  await page.goto('/');
  await openScreen(page, '내 하네스');
  await page.getByRole('button', { name: '계정 비교' }).click();
  await expect(page.getByRole('heading', { name: '계정 비교' })).toBeVisible();
  await expect(page.getByTestId('accounts-row').first()).toContainText('기본 폴더');
  await openScreen(page, '스킬 공유');
  await expect(page.getByTestId('skill-transfer')).toBeVisible();
  await page.getByRole('button', { name: '설정' }).first().click();
  await expect(page.getByRole('tab', { name: '스킬 옮기기' })).toHaveCount(0);
});

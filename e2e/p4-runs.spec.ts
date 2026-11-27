import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_CFG, ROOT, createProject, deleteAllProjects } from './helpers';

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

test('runs tab: weekly stats, session detail, time bar, filters, tool detail', async ({ page, request }) => {
  const p = await createProject(request, '기록테스트');
  installTranscript(p.rootPath);
  await page.goto('/');
  await page.getByTestId('project-기록테스트').click();
  await page.getByRole('tab', { name: '실행기록' }).click();

  const week = page.getByTestId('runs-week');
  await expect(week).toContainText('7.8K');
  await expect(week).toContainText('33.3%');
  await expect(week).toContainText('권한 거부1');
  await expect(page.getByTestId('run-item')).toHaveCount(1);
  await expect(page.getByTestId('run-item')).toContainText('회원 탈퇴 기능 추가해줘');
  await expect(page.getByTestId('run-title')).toHaveText('회원 탈퇴 기능 추가해줘');
  await expect(page.getByTestId('run-summary')).toContainText('서브에이전트 1');
  await expect(page.getByTestId('run-summary')).toContainText('Member.java (2회)');

  const timeline = page.getByTestId('run-timeline');
  await expect(timeline).toContainText('사용자: 회원 탈퇴 기능 추가해줘');
  await expect(timeline).toContainText('사용자: 아니 그거 말고 pnpm 써');
  await expect(timeline).toContainText('권한 규칙으로 거부');
  await expect(timeline).toContainText('대화 압축');
  await expect(timeline).toContainText('Stop 훅이 종료를 막음');

  await page.getByRole('button', { name: '오류', exact: true }).click();
  await expect(page.getByTestId('run-tool')).toHaveCount(2);
  await page.getByRole('button', { name: '도구', exact: true }).click();
  await expect(page.getByTestId('run-tool')).toHaveCount(6);
  await page.getByRole('button', { name: '전체', exact: true }).click();

  await page.getByTestId('run-tool').filter({ hasText: 'npm install' }).click();
  const detail = page.getByTestId('run-tool-detail');
  await expect(detail).toContainText('Bash');
  await expect(detail).toContainText('"command": "npm install"');
  await expect(detail).toContainText('npm ERR! use pnpm');
  await expect(detail).toContainText('RESULT · 오류');
  await page.getByRole('button', { name: '도구 상세 닫기' }).click();
  await expect(detail).toBeHidden();

  await page.getByRole('button', { name: '새로고침' }).click();
  await expect(page.getByTestId('run-item')).toHaveCount(1);
});

test('usage feeds the harness screens (skill used, weekly denials)', async ({ page, request }) => {
  const p = await createProject(request, '사용통계');
  installTranscript(p.rootPath);
  for (const n of ['commit-msg', 'api']) {
    fs.mkdirSync(path.join(p.rootPath, '.claude', 'skills', n), { recursive: true });
    fs.writeFileSync(path.join(p.rootPath, '.claude', 'skills', n, 'SKILL.md'), `---\nname: ${n}\ndescription: ${n}\n---\n절차\n`);
  }
  await page.goto('/');
  await page.getByTestId('project-사용통계').click();
  await page.getByRole('tab', { name: '하네스' }).click();
  await expect(page.getByTestId('card-settings')).toContainText('이번 주 거부 1회');
  await page.getByTestId('harness-nav-skills').click();
  await expect(page.getByTestId('skill-used-commit-msg')).toContainText('1회');
  await expect(page.getByTestId('skill-used-api')).toContainText('사용 없음');
});

test('runs tab with no sessions shows an empty state', async ({ page, request }) => {
  await createProject(request, '빈기록');
  await page.goto('/');
  await page.getByTestId('project-빈기록').click();
  await page.getByRole('tab', { name: '실행기록' }).click();
  await expect(page.getByText('최근 30일 동안 이 프로젝트에서 실행한 세션이 없습니다.')).toBeVisible();
});

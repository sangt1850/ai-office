import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createProject, deleteAllProjects } from './helpers';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

test('real claude assist edits only the draft', async ({ page, request }) => {
  const p = await createProject(request, '실제대화', { statusHook: false });
  const original = '# 프로젝트\n\n## 규칙\n- DTO는 dto 폴더에 둔다\n';
  fs.writeFileSync(path.join(p.rootPath, 'CLAUDE.md'), original);
  await page.goto('/');
  await page.getByTestId('project-실제대화').click();
  await page.getByRole('tab', { name: '하네스' }).click();
  await page.getByTestId('harness-nav-memory').click();
  await page.getByRole('button', { name: 'Claude에게 수정 요청' }).click();
  const panel = page.getByTestId('assist-panel');
  await panel.getByLabel('요청 입력').fill("'## 규칙' 섹션 끝에 '- 커밋 메시지는 영어로 쓴다' 한 줄만 추가해줘");
  await panel.getByRole('button', { name: '보내기' }).click();
  await expect(panel.getByTestId('assist-assistant').last()).toContainText('초안 v1', { timeout: 150_000 });
  await expect(page.getByTestId('memory-editor')).toHaveValue(/커밋 메시지는 영어로 쓴다/);
  await expect(page.getByTestId('memory-editor')).toHaveValue(/DTO는 dto 폴더에 둔다/);
  expect(fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).toBe(original);
});

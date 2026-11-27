import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { API, CLAUDE_CFG, ROOT, createProject, deleteAllProjects } from './helpers';

test.beforeAll(async ({ request }) => {
  await deleteAllProjects(request);
  fs.rmSync(path.join(CLAUDE_CFG, 'CLAUDE.md'), { force: true });
});

const old = new Date(Date.now() - 40 * 86400_000);

function installTranscript(rootPath: string) {
  const native = process.platform === 'win32' ? rootPath.replace(/\//g, '\\') : rootPath;
  const dir = path.join(CLAUDE_CFG, 'projects', native.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const text = fs.readFileSync(path.join(ROOT, 'fixtures', 'transcripts', 'sample.jsonl'), 'utf-8')
    .replace(/2026-11-26T01:00:/g, `${new Date().toISOString().slice(0, 13)}:00:`);
  fs.writeFileSync(path.join(dir, '11111111-2222-4333-8444-555555555555.jsonl'), text);
}

test('health: findings, Claude conflicts, propose bloat/unused, promote to global, ignore', async ({ page, request }) => {
  const a = await createProject(request, '점검A', { harnessMode: 'team' });
  const b = await createProject(request, '점검B', { harnessMode: 'team' });
  fs.writeFileSync(path.join(a.rootPath, 'CLAUDE.md'), ['# a', '## 규칙', '- 패키지 매니저는 pnpm만 사용한다', ...Array.from({ length: 230 }, (_, i) => `- 규칙 ${i}번 내용`)].join('\n') + '\n');
  fs.writeFileSync(path.join(b.rootPath, 'CLAUDE.md'), '# b\n## 규칙\n- 패키지 매니저는 pnpm만 사용한다\n- 테스트는 커밋 전에 항상 실행\n');
  // commit-msg is used in the transcript, reviewer is not
  for (const n of ['reviewer', 'commit-msg']) {
    fs.mkdirSync(path.join(a.rootPath, '.claude', 'skills', n), { recursive: true });
    fs.writeFileSync(path.join(a.rootPath, '.claude', 'skills', n, 'SKILL.md'), `---\nname: ${n}\ndescription: ${n}\n---\nx\n`);
    fs.utimesSync(path.join(a.rootPath, '.claude', 'skills', n, 'SKILL.md'), old, old);
  }
  installTranscript(a.rootPath);
  const pv = await (await request.post(`${API}/api/projects/${a.id}/hook-library/guard-secrets/preview`, { data: { enabled: true } })).json();
  await request.post(`${API}/api/harness/write`, { data: { projectId: a.id, key: pv.key, text: pv.after, expectedHash: pv.hash, reason: 'guard on' } });

  await page.goto('/');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '하네스 점검' }).click();
  await expect(page.getByRole('heading', { name: '하네스 점검' })).toBeVisible();
  const items = page.getByTestId('health-item');
  await expect(items).toHaveCount(4);
  await expect(page.getByTestId('health-summary')).toContainText('비대해진 문서1');

  // Claude finds a conflict in project B (fake model in E2E)
  await page.getByLabel('모순 찾을 프로젝트').selectOption({ label: '점검B' });
  await page.getByRole('button', { name: 'Claude로 충돌 규칙 찾기' }).click();
  await expect(items.filter({ hasText: '충돌' })).toContainText('테스트는 커밋 전에 항상 실행');
  await expect(items).toHaveCount(5);

  // ignore the quiet hook (and it stays gone after a re-check)
  await items.filter({ hasText: '비밀 파일 보호' }).getByRole('button', { name: '확인함' }).click();
  await expect(items).toHaveCount(4);
  await page.getByRole('button', { name: '지금 점검' }).click();
  await expect(items.filter({ hasText: '비밀 파일 보호' })).toHaveCount(0);

  // promote the shared rule to global
  await items.filter({ hasText: '전역 승격' }).getByRole('button', { name: '전역으로 올리기' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('diff-file')).toHaveCount(3);
  await expect(dialog.getByText('전역 · 모든 프로젝트')).toBeVisible();
  await dialog.getByRole('button', { name: '올리기' }).click();
  await expect(dialog).toBeHidden();
  expect(fs.readFileSync(path.join(CLAUDE_CFG, 'CLAUDE.md'), 'utf-8')).toContain('- 패키지 매니저는 pnpm만 사용한다');
  expect(fs.readFileSync(path.join(b.rootPath, 'CLAUDE.md'), 'utf-8')).not.toContain('pnpm만');
  expect(fs.readFileSync(path.join(a.rootPath, 'CLAUDE.md'), 'utf-8')).not.toContain('pnpm만');
  await expect(items.filter({ hasText: '전역 승격' })).toHaveCount(0);

  // unused skill → proposal → delete
  await items.filter({ hasText: 'reviewer' }).getByRole('button', { name: '제안 만들기' }).click();
  await expect(page.getByRole('heading', { name: '제안함' })).toBeVisible();
  await page.getByTestId('proposal-item').filter({ hasText: 'reviewer' }).click();
  await expect(page.getByText('파일 삭제', { exact: true })).toBeVisible();
  await expect(page.getByTestId('assist-panel')).toBeHidden();
  await page.getByRole('button', { name: '승인하고 적용' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '삭제' }).click();
  await expect.poll(() => fs.existsSync(path.join(a.rootPath, '.claude', 'skills', 'reviewer', 'SKILL.md'))).toBe(false);

  // bloat → proposal → edit via chat → apply
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '하네스 점검' }).click();
  await items.filter({ hasText: '비대화' }).getByRole('button', { name: '제안 만들기' }).click();
  await page.getByTestId('proposal-item').filter({ hasText: 'CLAUDE.md 줄이기' }).click();
  await expect(page.getByRole('button', { name: '승인하고 적용' })).toBeDisabled();
  await page.getByTestId('assist-panel').getByLabel('요청 입력').fill('중복 규칙을 합쳐서 줄여줘');
  await page.getByTestId('assist-panel').getByRole('button', { name: '보내기' }).click();
  await expect(page.getByText('대화로 고친 초안')).toBeVisible();
  await expect(page.getByRole('button', { name: '승인하고 적용' })).toBeEnabled();
  await page.getByRole('button', { name: '승인하고 적용' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.readFileSync(path.join(a.rootPath, 'CLAUDE.md'), 'utf-8')).toContain('(Claude) 중복 규칙을 합쳐서 줄여줘');
});

test('library: save skill from editor, add rule, copy into another project, delete', async ({ page, request }) => {
  const src = await createProject(request, '원본');
  const dst = await createProject(request, '대상', { harnessMode: 'team' });
  fs.mkdirSync(path.join(src.rootPath, '.claude', 'skills', 'api-spring'), { recursive: true });
  fs.writeFileSync(path.join(src.rootPath, '.claude', 'skills', 'api-spring', 'SKILL.md'), '---\nname: api-spring\ndescription: 스프링 API 작업\n---\n절차\n');
  fs.writeFileSync(path.join(dst.rootPath, 'CLAUDE.md'), '# dst\n## 규칙\n- a\n');

  await page.goto('/');
  await page.getByTestId('project-원본').click();
  await page.getByRole('tab', { name: '하네스' }).click();
  await page.getByTestId('harness-nav-skills').click();
  await page.getByTestId('skill-api-spring').click();
  await page.getByRole('button', { name: '라이브러리에 저장' }).click();
  await expect(page.getByText('라이브러리에 /api-spring을(를) 저장했습니다')).toBeVisible();
  await page.getByRole('button', { name: '라이브러리에 저장' }).click();
  await expect(page.getByRole('alert')).toContainText('같은 이름');

  await page.getByRole('button', { name: '내 하네스' }).click();
  await page.getByTestId('global-nav-library').click();
  await expect(page.getByTestId('library-item')).toHaveCount(1);
  await page.getByLabel('규칙 이름').fill('commit-en');
  await page.getByLabel('규칙 문장').fill('커밋 메시지는 영어로 쓴다');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByTestId('library-item')).toHaveCount(2);

  await page.getByLabel('복사할 프로젝트').selectOption({ label: '대상' });
  await page.getByTestId('library-item').filter({ hasText: 'commit-en' }).getByRole('button', { name: '복사' }).click();
  await expect(page.getByRole('dialog').getByText('- 커밋 메시지는 영어로 쓴다')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect(page.getByRole('status')).toContainText('대상에 commit-en을(를) 복사했습니다');
  expect(fs.readFileSync(path.join(dst.rootPath, 'CLAUDE.md'), 'utf-8')).toBe('# dst\n## 규칙\n- a\n- 커밋 메시지는 영어로 쓴다\n');

  await page.getByTestId('library-item').filter({ hasText: 'api-spring' }).getByRole('button', { name: '복사' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.existsSync(path.join(dst.rootPath, '.claude', 'skills', 'api-spring', 'SKILL.md'))).toBe(true);
  // copying again is refused
  await page.getByTestId('library-item').filter({ hasText: 'api-spring' }).getByRole('button', { name: '복사' }).click();
  await expect(page.getByRole('alert')).toContainText('이미 있습니다');

  await page.getByRole('button', { name: 'commit-en 라이브러리에서 삭제' }).click();
  await expect(page.getByTestId('library-item')).toHaveCount(1);
});

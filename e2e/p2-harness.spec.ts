import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { API, CLAUDE_CFG, createProject, deleteAllProjects, xterm, openScreen } from './helpers';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

async function openHarness(page: Page, name: string) {
  await page.goto('/');
  await page.getByTestId(`project-${name}`).click();
  await page.getByRole('tab', { name: '하네스' }).click();
}

function seed(dir: string) {
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest', lint: 'eslint .' } }));
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# 프로젝트\n\n## 명령\n- pnpm test\n- pnpm deploy\n\n## 규칙\n- DTO는 dto 폴더에 둔다\n');
}

test('map: memory and tokens, warnings link to the editor, write-mode toggle, terminal stays mounted', async ({ page, request }) => {
  const p = await createProject(request, '개요테스트', { harnessMode: 'team' });
  seed(p.rootPath);
  await page.goto('/');
  await page.getByTestId('project-개요테스트').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  await page.getByRole('tab', { name: '하네스' }).click();

  await expect(page.getByTestId('map-memory-card')).toContainText('CLAUDE.md');
  await expect(page.getByTestId('map-tokens')).toContainText('토큰');
  await expect(page.getByTestId('harness-nav-memory')).toContainText('⚠ 1');
  const issue = page.getByTestId('overview-issue').first();
  await expect(issue).toContainText('deploy');

  // write-mode toggle persists
  await page.getByRole('button', { name: '개인', exact: true }).click();
  await expect.poll(async () => (await (await request.get(`${API}/api/projects/${p.id}`)).json()).harnessMode).toBe('personal');
  await page.getByRole('button', { name: '팀', exact: true }).click();
  await expect.poll(async () => (await (await request.get(`${API}/api/projects/${p.id}`)).json()).harnessMode).toBe('team');

  // warning → editor with the line marked
  await issue.click();
  await expect(page.getByTestId('memory-editor')).toBeVisible();
  await expect(page.getByTestId('issues')).toContainText('5번째 줄');

  // terminal tab still has its screen
  await page.getByRole('tab', { name: '터미널' }).click();
  await expect(xterm(page)).toContainText('FAKE-TTY');
  await page.getByRole('tab', { name: '하네스' }).click();
  await expect(page.getByTestId('memory-editor')).toBeVisible();
});

test('CLAUDE.md editor: quick rule, preview, revert, save with team warning, conflict, CLAUDE.local.md', async ({ page, request }) => {
  const p = await createProject(request, '편집테스트', { harnessMode: 'team' });
  seed(p.rootPath);
  await openHarness(page, '편집테스트');
  await page.getByTestId('harness-nav-memory').click();
  const editor = page.getByTestId('memory-editor');
  await expect(editor).toHaveValue(/## 규칙/);

  // quick add into "## 규칙"
  await page.getByLabel('섹션').selectOption({ label: '## 규칙' });
  await page.getByLabel('규칙 내용').fill('패키지 매니저는 pnpm만 사용한다');
  await page.getByRole('button', { name: '추가', exact: true }).click();
  await expect(editor).toHaveValue(/- DTO는 dto 폴더에 둔다\n- 패키지 매니저는 pnpm만 사용한다\n/);
  // Enter in the input also adds (end of file)
  await page.getByLabel('섹션').selectOption({ label: '파일 끝' });
  await page.getByLabel('규칙 내용').fill('마지막 줄 규칙');
  await page.getByLabel('규칙 내용').press('Enter');
  await expect(editor).toHaveValue(/- 마지막 줄 규칙\n$/);

  // preview
  await page.getByRole('tab', { name: '미리보기' }).click();
  await expect(page.getByTestId('md-preview')).toContainText('패키지 매니저는 pnpm만 사용한다');
  await page.getByRole('tab', { name: '편집' }).click();

  // fixing the warning clears it
  const fixed = (await editor.inputValue()).replace('- pnpm deploy\n', '- pnpm lint\n');
  await editor.fill(fixed);
  await expect(page.getByTestId('issues')).toBeHidden();

  // revert discards the draft
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(editor).toHaveValue(/pnpm deploy/);
  await expect(page.getByRole('button', { name: '변경 확인' })).toBeDisabled();

  // edit and save
  await editor.fill(fixed);
  await page.getByRole('button', { name: '변경 확인' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('팀 · 커밋 대상')).toBeVisible();
  await expect(dialog.getByRole('note')).toContainText('커밋 대상 파일');
  await expect(dialog.getByTestId('apply-note')).toContainText('CLAUDE.md는 새로 여는 터미널부터');
  await expect(dialog.getByText('- pnpm lint')).toBeVisible();
  await dialog.getByRole('button', { name: '취소' }).click();
  expect(fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).toContain('pnpm deploy');
  await page.getByRole('button', { name: '변경 확인' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).toBe(fixed);
  await expect(page.getByRole('button', { name: '변경 확인' })).toBeDisabled();

  // conflict: the file changes on disk after we loaded it
  await editor.fill(fixed + '- 하나 더\n');
  fs.writeFileSync(path.join(p.rootPath, 'CLAUDE.md'), fixed + '- 다른 곳에서 고침\n');
  await page.getByRole('button', { name: '변경 확인' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('바뀌었습니다');
  await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
  expect(fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).toContain('다른 곳에서 고침');

  // CLAUDE.local.md (new personal file)
  await page.getByRole('tab', { name: /CLAUDE\.local\.md/ }).click();
  await expect(editor).toHaveValue('');
  await editor.fill('# 나만의 메모\n- 테스트는 꼭 돌린다\n');
  await page.getByRole('button', { name: '변경 확인' }).click();
  await expect(page.getByRole('dialog').getByText('새 파일')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('개인 · 커밋 안 됨')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.existsSync(path.join(p.rootPath, 'CLAUDE.local.md'))).toBe(true);
});

test('assist panel: conversation updates only the draft; clear and close', async ({ page, request }) => {
  const p = await createProject(request, '대화테스트');
  seed(p.rootPath);
  await openHarness(page, '대화테스트');
  await page.getByTestId('harness-nav-memory').click();
  await page.getByRole('button', { name: 'Claude에게 수정 요청' }).click();
  const panel = page.getByTestId('assist-panel');
  await panel.getByLabel('요청 입력').fill('린트 규칙 추가해줘');
  await panel.getByRole('button', { name: '보내기' }).click();
  await expect(panel.getByTestId('assist-assistant').last()).toContainText('요청을 반영했습니다');
  await expect(panel.getByTestId('assist-assistant').last()).toContainText('초안 v1 반영됨');
  await expect(page.getByTestId('memory-editor')).toHaveValue(/- \(Claude\) 린트 규칙 추가해줘/);
  await expect(page.getByText('Claude 초안 v1이 편집기에 반영됐습니다')).toBeVisible();
  // nothing written yet
  expect(fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).not.toContain('(Claude)');
  // Ctrl+Enter sends too
  await panel.getByLabel('요청 입력').fill('하나 더');
  await panel.getByLabel('요청 입력').press('Control+Enter');
  await expect(panel.getByTestId('assist-assistant')).toHaveCount(2);
  await expect(panel.getByTestId('assist-assistant').last()).toContainText('초안 v2');
  // history survives reopening
  await panel.getByRole('button', { name: '대화 패널 닫기' }).click();
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Claude에게 수정 요청' }).click();
  await expect(page.getByTestId('assist-user')).toHaveCount(2);
  await page.getByRole('button', { name: '대화 지우기' }).click();
  await expect(page.getByTestId('assist-user')).toHaveCount(0);
  // save the AI draft with its reason
  await page.getByRole('button', { name: '변경 확인' }).click();
  await expect(page.getByRole('dialog')).toContainText('Claude 초안 v2 반영');
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).toContain('(Claude) 하나 더');
});

test('assist panel: folders Claude may read are added, validated, sent, remembered and removed', async ({ page, request }) => {
  const p = await createProject(request, '폴더읽기');
  seed(p.rootPath);
  fs.mkdirSync(path.join(p.rootPath, 'web'), { recursive: true });
  fs.writeFileSync(path.join(p.rootPath, 'web', 'CLAUDE.md'), '# web\n- 커밋은 한국어\n');
  await openHarness(page, '폴더읽기');
  await page.getByTestId('harness-nav-memory').click();
  await page.getByRole('button', { name: 'Claude에게 수정 요청' }).click();
  const panel = page.getByTestId('assist-panel');
  await expect(panel.getByRole('button', { name: '추가' })).toBeDisabled();

  // a missing folder is rejected by the server and the message is kept for retry
  await panel.getByLabel('읽을 폴더 경로').fill(path.join(p.rootPath, 'nope'));
  await panel.getByRole('button', { name: '추가' }).click();
  await panel.getByLabel('요청 입력').fill('web 규칙 합쳐줘');
  await panel.getByRole('button', { name: '보내기' }).click();
  await expect(panel.getByRole('alert')).toContainText('폴더가 없습니다');
  await expect(panel.getByLabel('요청 입력')).toHaveValue('web 규칙 합쳐줘');
  await panel.getByRole('button', { name: `${path.join(p.rootPath, 'nope')} 읽기 허용 해제` }).click();

  // a real folder (quoted, as copied from Explorer) is passed to Claude
  await panel.getByLabel('읽을 폴더 경로').fill(`"${p.rootPath}"`);
  await panel.getByLabel('읽을 폴더 경로').press('Enter');
  await expect(panel.getByTestId('assist-read-dirs')).toContainText(p.rootPath);
  await panel.getByRole('button', { name: '보내기' }).click();
  await expect(panel.getByTestId('assist-assistant').last()).toContainText('읽은 폴더:');
  await expect(panel.getByTestId('assist-assistant').last()).toContainText(fs.realpathSync.native(p.rootPath));

  // remembered for this project after reopening the panel
  await panel.getByRole('button', { name: '대화 패널 닫기' }).click();
  await page.getByRole('button', { name: 'Claude에게 수정 요청' }).click();
  await expect(panel.getByTestId('assist-read-dirs')).toContainText(p.rootPath);

  // removing it goes back to the no-tools mode
  await panel.getByRole('button', { name: `${p.rootPath} 읽기 허용 해제` }).click();
  await panel.getByLabel('요청 입력').fill('하나 더');
  await panel.getByRole('button', { name: '보내기' }).click();
  await expect(panel.getByTestId('assist-assistant').last()).toContainText('요청을 반영했습니다: 하나 더');
  await expect(panel.getByTestId('assist-assistant').last()).not.toContainText('읽은 폴더');
  // nothing was written by the conversation
  expect(fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).not.toContain('(Claude)');
});

test('skills: create, edit, delete', async ({ page, request }) => {
  const p = await createProject(request, '스킬테스트');
  await openHarness(page, '스킬테스트');
  await page.getByTestId('harness-nav-skills').click();
  await page.getByRole('button', { name: '새 스킬' }).click();
  await page.getByLabel('스킬 이름').fill('deploy');
  await page.getByLabel('스킬 설명').fill('배포해 달라고 할 때 사용');
  await page.getByLabel('스킬 절차').fill('1. 빌드\n2. 업로드\n');
  await page.getByRole('button', { name: '만들기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  const f = path.join(p.rootPath, '.claude', 'skills', 'deploy', 'SKILL.md');
  await expect.poll(() => fs.existsSync(f)).toBe(true);
  expect(fs.readFileSync(f, 'utf-8')).toContain('description: 배포해 달라고 할 때 사용');
  await expect(page.getByRole('heading', { name: '/deploy' })).toBeVisible();
  await expect(page.getByLabel('스킬 이름')).toHaveAttribute('readonly', '');
  await page.getByLabel('스킬 설명').fill('배포 요청 시');
  await page.getByRole('button', { name: '변경 확인' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.readFileSync(f, 'utf-8')).toContain('description: 배포 요청 시');
  await page.getByRole('button', { name: '삭제' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '삭제' }).click();
  await expect.poll(() => fs.existsSync(f)).toBe(false);
});

test('commands: project and global commands are listed, edited without adding frontmatter, deleted', async ({ page, request }) => {
  const p = await createProject(request, '명령테스트');
  await createProject(request, '다른프로젝트');
  const f = path.join(p.rootPath, '.claude', 'commands', 'commit-msg.md');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '변경사항을 기능별로 나눠 커밋하세요.\n');
  const g = path.join(CLAUDE_CFG, 'commands', 'weekly-report.md');
  fs.mkdirSync(path.dirname(g), { recursive: true });
  fs.writeFileSync(g, '이번 주 보고서를 쓰세요.\n');
  try {
    await openHarness(page, '명령테스트');
    // the harness menu no longer carries a project switcher
    await expect(page.getByLabel('프로젝트 상태')).toHaveCount(0);
    await expect(page.getByTestId('map-skill-card')).toContainText('/weekly-report');
    await expect(page.getByTestId('map-skill-card')).toContainText('/commit-msg');
    await page.getByTestId('harness-nav-skills').click();
    await expect(page.getByTestId('command-commit-msg')).toBeVisible();
    await expect(page.getByTestId('command-weekly-report')).toBeVisible();

    // global command is read-only here
    await page.getByTestId('command-weekly-report').click();
    await expect(page.getByText('전역 명령입니다')).toBeVisible();
    await expect(page.getByRole('button', { name: '변경 확인' })).toHaveCount(0);

    // edit the body only: no frontmatter is added
    await page.getByTestId('command-commit-msg').click();
    await expect(page.getByRole('heading', { name: '/commit-msg' })).toBeVisible();
    await expect(page.getByRole('button', { name: '라이브러리에 저장' })).toHaveCount(0);
    await page.getByLabel('스킬 절차').fill('변경사항을 기능별로 나눠 커밋하세요. $ARGUMENTS\n');
    await page.getByRole('button', { name: '변경 확인' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
    await expect.poll(() => fs.readFileSync(f, 'utf-8')).toBe('변경사항을 기능별로 나눠 커밋하세요. $ARGUMENTS\n');

    // a description adds frontmatter
    await page.getByLabel('스킬 설명').fill('기능별 커밋');
    await page.getByRole('button', { name: '변경 확인' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
    await expect.poll(() => fs.readFileSync(f, 'utf-8')).toBe('---\ndescription: 기능별 커밋\n---\n변경사항을 기능별로 나눠 커밋하세요. $ARGUMENTS\n');

    await page.getByRole('button', { name: '삭제' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '삭제' }).click();
    await expect.poll(() => fs.existsSync(f)).toBe(false);
    await expect(page.getByTestId('command-commit-msg')).toHaveCount(0);
  } finally {
    fs.rmSync(g, { force: true });
  }
});

test('settings: add rule, check command, delete rule, raw JSON validation and save', async ({ page, request }) => {
  const p = await createProject(request, '권한테스트');
  await openHarness(page, '권한테스트');
  await page.getByTestId('harness-nav-settings').click();

  await page.getByLabel('판정').selectOption('deny');
  await page.getByLabel('새 규칙').fill('Bash(git push:*)');
  await page.getByLabel('저장할 파일').selectOption({ label: '개인 settings.local.json' });
  await page.getByRole('button', { name: '규칙 추가' }).click();
  await expect(page.getByRole('dialog').getByText('"Bash(git push:*)"')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect(page.getByTestId('perm-rule').filter({ hasText: 'Bash(git push:*)' })).toBeVisible();
  const local = JSON.parse(fs.readFileSync(path.join(p.rootPath, '.claude', 'settings.local.json'), 'utf-8'));
  expect(local.permissions.deny).toEqual(['Bash(git push:*)']);
  expect(JSON.stringify(local.hooks)).toContain('aioffice:status-report'); // status hook kept

  await page.getByLabel('검사할 명령').fill('Bash(git push origin main)');
  await page.getByRole('button', { name: '검사' }).click();
  await expect(page.getByTestId('check-result')).toContainText('차단');
  await page.getByLabel('검사할 명령').fill('Bash(ls)');
  await page.getByLabel('검사할 명령').press('Enter');
  await expect(page.getByTestId('check-result')).toContainText('규칙 없음');

  await page.getByRole('button', { name: 'Bash(git push:*) 삭제' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect(page.getByTestId('perm-rule').filter({ hasText: 'Bash(git push:*)' })).toBeHidden();

  // raw tab
  await page.getByRole('tab', { name: '파일별 원문' }).click();
  await page.getByRole('button', { name: '프로젝트 settings.json' }).click();
  const raw = page.getByLabel('설정 원문');
  await raw.fill('{ "model": ');
  await expect(page.getByTestId('issues')).toContainText('JSON 오류');
  await expect(page.getByRole('button', { name: '변경 확인' })).toBeDisabled();
  await raw.fill('{\n  "model": "sonnet"\n}\n');
  await expect(page.getByTestId('issues')).toBeHidden();
  await page.getByRole('button', { name: '변경 확인' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.existsSync(path.join(p.rootPath, '.claude', 'settings.json'))).toBe(true);
  await page.getByRole('tab', { name: '폼' }).click();
  await expect(page.getByText('"sonnet"')).toBeVisible();
});

test('history: list, diff, revert', async ({ page, request }) => {
  const p = await createProject(request, '이력테스트');
  seed(p.rootPath);
  const cur = await (await request.get(`${API}/api/harness/file?projectId=${p.id}&key=project:CLAUDE.md`)).json();
  const w = await request.post(`${API}/api/harness/write`, { data: { projectId: p.id, key: 'project:CLAUDE.md', text: cur.text + '- 새 규칙\n', expectedHash: cur.hash, reason: 'API로 규칙 추가' } });
  expect(w.status()).toBe(201);
  await openHarness(page, '이력테스트');
  await page.getByTestId('harness-nav-history').click();
  await expect(page.getByTestId('history-item').first()).toContainText('API로 규칙 추가');
  await page.getByTestId('history-item').first().click();
  await expect(page.getByTestId('history-diff')).toContainText('+ - 새 규칙');
  await page.getByRole('button', { name: '이 변경 되돌리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '되돌리기' }).click();
  await expect.poll(() => fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).not.toContain('새 규칙');
  await expect(page.getByTestId('history-item').first()).toContainText('되돌리기');
});

test('내 하네스: global CLAUDE.md, skills and settings live in the account config dir; no agents menu', async ({ page, request }) => {
  await createProject(request, '전역테스트');
  await page.goto('/');
  await openScreen(page, '내 하네스');
  await expect(page.getByRole('heading', { name: '내 하네스' })).toBeVisible();
  await expect(page.getByTestId('global-desc')).toContainText('claude-config');
  const editor = page.getByTestId('memory-editor');
  await editor.fill('# 전역 규칙\n- 한국어로 답한다\n');
  await page.getByRole('button', { name: '변경 확인' }).click();
  await expect(page.getByRole('dialog').getByText('전역 · 모든 프로젝트')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.existsSync(path.join(CLAUDE_CFG, 'CLAUDE.md'))).toBe(true);

  await expect(page.getByTestId('global-nav-agents')).toHaveCount(0);
  await page.getByTestId('global-nav-skills').click();
  await page.getByRole('button', { name: '새 스킬' }).click();
  await page.getByLabel('스킬 이름').fill('review');
  await page.getByLabel('스킬 설명').fill('코드 리뷰를 요청할 때');
  await page.getByLabel('스킬 절차').fill('1. diff를 읽는다\n');
  await page.getByRole('button', { name: '만들기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.existsSync(path.join(CLAUDE_CFG, 'skills', 'review', 'SKILL.md'))).toBe(true);

  await page.getByTestId('global-nav-settings').click();
  await page.getByLabel('새 규칙').fill('Read(./.env)');
  await page.getByLabel('판정').selectOption('deny');
  await page.getByRole('button', { name: '규칙 추가' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.existsSync(path.join(CLAUDE_CFG, 'settings.json'))).toBe(true);

  await page.getByTestId('global-nav-history').click();
  const items = page.getByTestId('history-item');
  await expect(items.nth(0)).toContainText('규칙 추가');
  await expect(items.nth(1)).toContainText('스킬 생성');
  await expect(items.nth(2)).toContainText('편집기에서 수정');

  // the project view shows global items as read-only
  await page.getByTestId('project-전역테스트').click();
  await page.getByRole('tab', { name: '하네스' }).click();
  await expect(page.getByTestId('harness-nav-agents')).toHaveCount(0);
  await page.getByTestId('harness-nav-skills').click();
  await page.getByTestId('skill-review').click();
  await expect(page.getByText('전역 스킬입니다.')).toBeVisible();
  await expect(page.getByLabel('스킬 설명')).toHaveAttribute('readonly', '');
  fs.rmSync(path.join(CLAUDE_CFG, 'skills', 'review'), { recursive: true, force: true });
});

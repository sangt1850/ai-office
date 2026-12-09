import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  API, createProject, deleteAllProjects, makeProjectDir, terminals, sendHook,
  spyNotifications, notes, xterm, typeInTerminal, writeTranscript,
} from './helpers';

test.beforeAll(async ({ request }) => {
  await deleteAllProjects(request);
});

test('first run shows registration; validation, folder browser, preview and register', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '프로젝트 등록' })).toBeVisible();

  const submit = page.getByRole('button', { name: '등록', exact: true });
  await expect(submit).toBeDisabled();

  // Nonexistent folder
  await page.getByLabel('프로젝트 경로').fill('Z:/no/such/folder');
  await expect(page.getByText('폴더가 없습니다')).toBeVisible();
  await expect(submit).toBeDisabled();

  // Folder browser opens and closes
  await page.getByRole('button', { name: '폴더 찾아보기' }).click();
  await expect(page.getByText('폴더 선택', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '취소' }).first().click();
  await expect(page.getByText('폴더 선택', { exact: true })).toBeHidden();

  // Real folder with two sub apps
  const dir = makeProjectDir('regi');
  fs.mkdirSync(path.join(dir, 'api'));
  fs.writeFileSync(path.join(dir, 'api', 'package.json'), '{"name":"api"}');
  fs.mkdirSync(path.join(dir, 'web'));
  fs.writeFileSync(path.join(dir, 'web', 'package.json'), '{"name":"web"}');
  await page.getByLabel('프로젝트 경로').fill(dir);
  await expect(page.getByLabel('프로젝트 이름')).toHaveValue(path.basename(dir));
  await expect(page.getByText('하네스 기본 쓰기 위치')).toBeVisible();
  // not a git repo → team recommended
  await expect(page.getByRole('radio', { name: /팀 · CLAUDE.md/ })).toBeChecked();
  await page.getByRole('radio', { name: /개인 · 커밋 안 되는/ }).check();
  await expect(page.getByRole('radio', { name: /개인 · 커밋 안 되는/ })).toBeChecked();

  // Rename the project
  await page.getByLabel('프로젝트 이름').fill('등록테스트');

  // Preview the hook
  await expect(page.getByLabel('상태 보고 훅 설치')).toBeChecked();
  await page.getByRole('button', { name: '설치될 내용 미리보기' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('aioffice:status-report').first()).toBeVisible();
  await expect(dialog.getByText('개인 · 커밋 안 됨')).toBeVisible();
  await dialog.getByRole('button', { name: '확인' }).click();
  await expect(dialog).toBeHidden();
  expect(fs.existsSync(path.join(dir, '.claude', 'settings.local.json'))).toBe(false);

  await submit.click();
  await expect(page.getByTestId('project-등록테스트')).toBeVisible();
  await expect(page.getByRole('heading', { name: '등록테스트' })).toBeVisible();
  // first terminal is created automatically and the fake claude starts
  await expect(page.getByTestId('terminal-tab-1')).toBeVisible();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  // hook installed on disk; no banner
  expect(fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf-8')).toContain('aioffice:status-report');
  await expect(page.getByTestId('status-hook-banner')).toBeHidden();
});

test('terminal: type, new tab, rename, close, exit by Ctrl-C', async ({ page, request }) => {
  const p = await createProject(request, '터미널테스트');
  await page.goto('/');
  await page.getByTestId('project-터미널테스트').click();
  await expect(page.getByTestId('terminal-tab-1')).toBeVisible();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });

  // the fake CLI received our env and no parent-session markers
  const text = await xterm(page).innerText();
  expect(text.replace(/\s/g, '')).toContain(`"AIOFFICE_PROJECT_ID":"${p.id}"`);
  expect(text.replace(/\s/g, '')).toContain('"CLAUDECODE":null');

  await typeInTerminal(page, 'hello');
  await expect(xterm(page)).toContainText('echo:h');

  // + new terminal
  await page.getByRole('button', { name: '새 터미널' }).click();
  await expect(page.getByTestId('terminal-tab-2')).toHaveAttribute('aria-selected', 'true');
  expect(await terminals(request, p.id)).toHaveLength(2);

  // switch back by clicking the first tab
  await page.getByTestId('terminal-tab-1').click();
  await expect(page.getByTestId('terminal-tab-1')).toHaveAttribute('aria-selected', 'true');

  // rename by double click
  await page.getByTestId('terminal-tab-2').getByText('Terminal 2').dblclick();
  const input = page.getByLabel('터미널 이름');
  await input.fill('api 작업');
  await input.press('Enter');
  await expect(page.getByTestId('terminal-tab-2')).toContainText('api 작업');
  await expect.poll(async () => (await terminals(request, p.id)).find((t) => t.index === 2)?.label).toBe('api 작업');

  // Escape cancels rename
  await page.getByTestId('terminal-tab-2').getByText('api 작업').dblclick();
  await page.getByLabel('터미널 이름').fill('취소될 이름');
  await page.getByLabel('터미널 이름').press('Escape');
  await expect(page.getByTestId('terminal-tab-2')).toContainText('api 작업');

  // close tab 2 with ×
  await page.getByTestId('terminal-tab-2').hover();
  await page.getByRole('button', { name: 'api 작업 닫기' }).click();
  await expect(page.getByTestId('terminal-tab-2')).toBeHidden();
  // a late status message for the closed terminal must not bring the tab back (it used to flicker back and vanish again)
  await page.waitForTimeout(3000);
  await expect(page.getByTestId('terminal-tab-2')).toBeHidden();
  await expect(page.locator('[data-testid^="terminal-tab-"]')).toHaveCount(1);
  await expect.poll(async () => (await terminals(request, p.id)).length, { timeout: 8000 }).toBe(1);

  // Ctrl-C twice exits the CLI → tab disappears, empty state shows
  await page.locator('.xterm-screen').locator('visible=true').first().click();
  await page.keyboard.press('Control+C');
  await page.keyboard.press('Control+C');
  await expect(page.getByTestId('terminal-tab-1')).toBeHidden({ timeout: 8000 });
  await expect(page.getByText('열린 터미널이 없습니다')).toBeVisible();
  await page.getByRole('button', { name: '새 터미널' }).last().click();
  // numbering continues (Terminal 3); exactly one tab is open again
  await expect(page.locator('[data-testid^="terminal-tab-"]')).toHaveCount(1);
  await expect(page.getByTestId('terminal-tab-3')).toContainText('Terminal 3');
});

test('status: hook reports drive tab dots, sidebar, toasts and browser notifications', async ({ page, request, context }) => {
  await context.grantPermissions(['notifications']);
  await spyNotifications(page);
  const a = await createProject(request, '상태A');
  const b = await createProject(request, '상태B');
  await page.goto('/');

  await page.getByTestId('project-상태A').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  const [ta] = await terminals(request, a.id);
  await page.getByTestId('project-상태B').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  const [tb] = await terminals(request, b.id);

  // A works in the background
  await sendHook(request, ta!.ptyId, a.id, 'SessionStart');
  await sendHook(request, ta!.ptyId, a.id, 'UserPromptSubmit');
  await expect(page.getByTestId('project-상태A')).toHaveAttribute('data-state', 'working');
  await expect(page.getByTestId('project-상태A')).toContainText('작업중');

  // A asks for permission while we look at B → toast + browser notification + red ring
  await sendHook(request, ta!.ptyId, a.id, 'Notification-permission_prompt');
  await expect(page.getByTestId('project-상태A')).toContainText('권한대기');
  const toast = page.getByTestId('toast').filter({ hasText: '상태A' });
  await expect(toast).toContainText('권한을 기다립니다');
  await expect.poll(async () => (await notes(page)).map((n) => n.title)).toContain('상태A: 권한을 기다립니다');

  // B (visible) finishing does NOT notify by default
  await sendHook(request, tb!.ptyId, b.id, 'UserPromptSubmit');
  await expect(page.getByTestId('terminal-tab-1')).toHaveAttribute('data-state', 'working');
  await sendHook(request, tb!.ptyId, b.id, 'Stop');
  // visible terminal is marked seen automatically → idle
  await expect(page.getByTestId('terminal-tab-1')).toHaveAttribute('data-state', 'idle');
  expect((await notes(page)).some((n) => n.title.startsWith('상태B'))).toBe(false);

  // Click "보기" on A's toast → jumps to A's terminal, permission still waiting but seen
  await toast.getByRole('button', { name: '보기' }).click();
  await expect(page.getByRole('heading', { name: '상태A' })).toBeVisible();
  await expect.poll(async () => {
    const st = await (await request.get(`${API}/api/terminals/status`)).json() as Array<{ ptyId: string; seen: boolean; state: string }>;
    return st.find((s) => s.ptyId === ta!.ptyId);
  }).toMatchObject({ state: 'waiting', seen: true });

  // Permission answered → working → done while visible → idle
  await sendHook(request, ta!.ptyId, a.id, 'PostToolUse');
  await expect(page.getByTestId('terminal-tab-1')).toHaveAttribute('data-state', 'working');
  await sendHook(request, ta!.ptyId, a.id, 'Stop');
  await expect(page.getByTestId('terminal-tab-1')).toHaveAttribute('data-state', 'idle');

  // Toast close button
  await sendHook(request, tb!.ptyId, b.id, 'UserPromptSubmit');
  await sendHook(request, tb!.ptyId, b.id, 'Stop');
  const tb2 = page.getByTestId('toast').filter({ hasText: '상태B' });
  await expect(tb2).toContainText('작업 완료');
  await tb2.getByRole('button', { name: '알림 닫기' }).click();
  await expect(tb2).toBeHidden();
  await expect(page.getByTestId('project-상태B')).toContainText('완료');
});

test('switching projects keeps terminals and restores their screen', async ({ page, request }) => {
  const a = await createProject(request, '전환A');
  await createProject(request, '전환B');
  await page.goto('/');
  await page.getByTestId('project-전환A').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  await typeInTerminal(page, 'marker123');
  await expect(xterm(page)).toContainText('echo:m');
  await page.getByTestId('project-전환B').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  await page.getByTestId('project-전환A').click();
  // replayed from the server buffer, no new terminal created
  await expect(xterm(page)).toContainText('echo:m');
  expect(await terminals(request, a.id)).toHaveLength(1);
  // a full page reload also restores
  await page.reload();
  await page.getByTestId('project-전환A').click();
  await expect(xterm(page)).toContainText('echo:m', { timeout: 15_000 });
  expect(await terminals(request, a.id)).toHaveLength(1);
});

test('resume dialog: empty state, list, search, resume into new tab, Esc', async ({ page, request }) => {
  const p = await createProject(request, '재개테스트');
  await page.goto('/');
  await page.getByTestId('project-재개테스트').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });

  await page.getByRole('button', { name: '이전 세션 재개' }).first().click();
  await expect(page.getByText('이 프로젝트에서 실행한 세션이 없습니다')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  writeTranscript(p.rootPath, '9349763c-b1db-4522-bb5f-f5d8099a69ef', '회원 탈퇴 기능 추가해줘');
  writeTranscript(p.rootPath, '39755814-c4de-489f-9131-f5d12041eadc', '로그인 세션 만료 30분');
  await page.getByRole('button', { name: '이전 세션 재개' }).first().click();
  await expect(page.getByTestId('resume-item')).toHaveCount(2);
  await page.getByLabel('세션 검색').fill('로그인');
  await expect(page.getByTestId('resume-item')).toHaveCount(1);
  await page.getByLabel('세션 검색').fill('없는검색어');
  await expect(page.getByText('검색 결과가 없습니다')).toBeVisible();
  await page.getByLabel('세션 검색').fill('탈퇴');
  await page.getByTestId('resume-item').first().click();
  await page.getByRole('dialog').getByRole('button', { name: '재개', exact: true }).click();
  await expect(page.getByTestId('terminal-tab-2')).toContainText('재개');
  await expect(xterm(page)).toContainText('9349763c', { timeout: 15_000 });
  const text = (await xterm(page).innerText()).replace(/\s/g, '');
  expect(text).toContain('"--resume","9349763c-b1db-4522-bb5f-f5d8099a69ef"');

  // Close button
  await page.getByRole('button', { name: '이전 세션 재개' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('status hook banner installs the hook through the diff dialog', async ({ page, request }) => {
  const p = await createProject(request, '배너테스트', { statusHook: false });
  await page.goto('/');
  await page.getByTestId('project-배너테스트').click();
  const banner = page.getByTestId('status-hook-banner');
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: '켜기' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('새 파일')).toBeVisible();
  // cancel first
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(dialog).toBeHidden();
  await expect(banner).toBeVisible();
  // then install
  await banner.getByRole('button', { name: '켜기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '설치' }).click();
  await expect(banner).toBeHidden();
  expect(fs.readFileSync(path.join(p.rootPath, '.claude', 'settings.local.json'), 'utf-8')).toContain('aioffice:status-report');
});

test('settings: models, notification toggles persist, doctor, other tabs', async ({ page, request }) => {
  await createProject(request, '설정테스트');
  await page.goto('/');
  await page.getByRole('button', { name: '설정' }).click();
  await expect(page.getByRole('tab', { name: '실행 · 알림' })).toHaveAttribute('aria-selected', 'true');

  await page.getByLabel('터미널 기본 모델').selectOption('sonnet');
  await expect(page.getByText('저장됨 · 새로 여는 터미널부터 적용')).toBeVisible();
  expect((await (await request.get(`${API}/api/config`)).json()).terminalModel).toBe('sonnet');
  await page.getByLabel('앱 작업 모델').selectOption('sonnet');
  await expect.poll(async () => (await (await request.get(`${API}/api/config`)).json()).oneshotModel).toBe('sonnet');
  await page.getByLabel('터미널 기본 모델').selectOption('');
  await page.getByLabel('앱 작업 모델').selectOption('haiku');
  await expect.poll(async () => (await (await request.get(`${API}/api/config`)).json())).toEqual({ terminalModel: '', oneshotModel: 'haiku' });

  const done = page.getByRole('checkbox', { name: '작업 완료' });
  await expect(done).toBeChecked();
  await done.uncheck();
  await page.getByRole('checkbox', { name: '보고 있는 터미널도 알림' }).check();
  await page.reload();
  await page.getByRole('button', { name: '설정' }).click();
  await expect(page.getByRole('checkbox', { name: '작업 완료' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: '보고 있는 터미널도 알림' })).toBeChecked();
  await page.getByRole('checkbox', { name: '작업 완료' }).check();
  await page.getByRole('checkbox', { name: '보고 있는 터미널도 알림' }).uncheck();

  await page.getByRole('tab', { name: '환경 점검' }).click();
  await expect(page.getByTestId('doctor-hook-format')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('doctor-node')).toContainText('Node.js');
  await page.getByRole('button', { name: '다시 점검' }).click();
  await expect(page.getByTestId('doctor-git')).toBeVisible({ timeout: 20_000 });

  await page.getByRole('tab', { name: '터미널 모양' }).click();
  await expect(page.getByText('글꼴', { exact: true })).toBeVisible();
  await expect(page.getByText('글자 크기', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '계정' }).click();
  await expect(page.getByRole('tab', { name: '계정' })).toHaveAttribute('aria-selected', 'true');
});

test('sidebar: collapse/expand, add project button, delete project via context menu', async ({ page, request }) => {
  const p = await createProject(request, '삭제테스트');
  await page.goto('/');
  await page.getByTestId('project-삭제테스트').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });

  await page.getByRole('button', { name: '사이드바 접기' }).click();
  await expect(page.getByRole('button', { name: '사이드바 펼치기' })).toBeVisible();
  await expect(page.getByTestId('project-삭제테스트')).toBeHidden();
  await page.getByRole('button', { name: '사이드바 펼치기' }).click();
  await expect(page.getByTestId('project-삭제테스트')).toBeVisible();

  // add project opens the registration screen and cancel returns
  await page.getByRole('button', { name: '프로젝트 추가' }).first().click();
  await expect(page.getByRole('heading', { name: '프로젝트 등록' })).toBeVisible();
  await page.getByRole('button', { name: '취소' }).click();
  await expect(page.getByTestId('project-삭제테스트')).toBeVisible();

  // context menu → cancel → delete
  await page.getByTestId('project-삭제테스트').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '프로젝트 삭제' }).click();
  await expect(page.getByText('프로젝트 폴더의 파일은 지우지 않습니다')).toBeVisible();
  await page.getByRole('button', { name: '취소' }).click();
  await expect(page.getByTestId('project-삭제테스트')).toBeVisible();
  await page.getByTestId('project-삭제테스트').hover();
  await page.getByRole('button', { name: '삭제테스트 메뉴' }).click();
  await page.getByRole('menuitem', { name: '프로젝트 삭제' }).click();
  await page.getByRole('button', { name: '삭제', exact: true }).click();
  await expect(page.getByTestId('project-삭제테스트')).toBeHidden();
  expect((await request.get(`${API}/api/projects/${p.id}`)).status()).toBe(404);
  // folder kept, our hook removed
  expect(fs.existsSync(p.rootPath)).toBe(true);
  expect(fs.readFileSync(path.join(p.rootPath, '.claude', 'settings.local.json'), 'utf-8')).not.toContain('aioffice:status-report');
});

test('paste: an image is uploaded and its path pasted (nothing drawn into the screen); text goes to the pty', async ({ page, request }) => {
  const p = await createProject(request, '붙여넣기');
  await page.goto('/');
  await page.getByTestId('project-붙여넣기').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  await typeInTerminal(page, 'a');
  await expect(xterm(page)).toContainText('echo:a');

  // a screenshot on the clipboard (1x1 PNG), as the browser's paste event delivers it
  await page.locator('.xterm-helper-textarea').locator('visible=true').first().evaluate((el) => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([png], 'image.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('status')).toContainText('이미지를 붙여넣었습니다');
  await expect(xterm(page)).toContainText('screenshot-');
  await expect(xterm(page)).not.toContainText('[image:');
  const uploads = path.join(p.rootPath, '.aioffice', 'uploads');
  const files = fs.readdirSync(uploads);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/^screenshot-.*\.png$/);
  // pasted images never show up in the project's git status
  expect(fs.readFileSync(path.join(p.rootPath, '.aioffice', '.gitignore'), 'utf-8').trim()).toBe('*');

  // plain text keeps going through xterm's own paste
  await page.locator('.xterm-helper-textarea').locator('visible=true').first().evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'pasted한글');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(xterm(page)).toContainText('echo:pasted한글');
  expect(fs.readdirSync(uploads)).toHaveLength(1);
});

test('wide characters keep their cells across a project switch (screen restored, not raw output)', async ({ page, request }) => {
  await createProject(request, '폭A');
  await createProject(request, '폭B');
  await page.goto('/');
  await page.getByTestId('project-폭A').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  await typeInTerminal(page, '한글✻⏺끝');
  await expect(xterm(page)).toContainText('끝');
  // Compare text and the echo row; where a line printed before the first fit wraps may differ
  // (that line was laid out for the pty's starting size), the content must not.
  const flat = async () => (await xterm(page).innerText()).replace(/\s+/g, '');
  const echoRow = async () => (await xterm(page).innerText()).split('\n').find((l) => l.includes('echo:끝'))?.trimEnd();
  const before = await flat();
  const beforeRow = await echoRow();
  expect(beforeRow).toContain('echo:한echo:글echo:✻echo:⏺echo:끝');
  await page.getByTestId('project-폭B').click();
  await expect(xterm(page)).toContainText('FAKE-TTY', { timeout: 15_000 });
  await page.getByTestId('project-폭A').click();
  await expect(xterm(page)).toContainText('끝');
  expect(await flat()).toBe(before);
  expect(await echoRow()).toBe(beforeRow);
});

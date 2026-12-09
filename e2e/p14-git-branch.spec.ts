import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createProject, deleteAllProjects, makeProjectDir } from './helpers';

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: GIT_ENV, stdio: 'pipe' }).toString();
const write = (dir: string, file: string, text: string) => fs.writeFileSync(path.join(dir, file), text);

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

/** A repo with a bare remote and one pushed commit on main. */
function repoWithRemote(name: string): { root: string; remote: string } {
  const root = makeProjectDir(name);
  const remote = makeProjectDir(`${name}-remote`);
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'a.txt', 'one\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', '첫 커밋');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  return { root, remote };
}

function cloneOf(remote: string, label: string): string {
  const other = makeProjectDir(`${label}-other`);
  git(other, 'clone', '-q', '-b', 'main', remote, 'c');
  return path.join(other, 'c');
}

async function openGit(page: Page, project: string): Promise<ReturnType<Page['getByTestId']>> {
  await page.goto('/');
  await page.getByTestId(`project-${project}`).click();
  await page.getByRole('tab', { name: 'Git' }).click();
  return page.getByTestId('git-panel');
}

test('branch popup: switch to a remote branch, create, rename, delete, blocked switch explains why', async ({ page, request }) => {
  test.setTimeout(120_000);
  const { root, remote } = repoWithRemote('브랜치');
  // a remote-only branch "dev" with a different a.txt
  const clone = cloneOf(remote, '브랜치');
  git(clone, 'checkout', '-q', '-b', 'dev');
  write(clone, 'a.txt', 'dev version\n');
  git(clone, 'commit', '-q', '-am', 'dev 커밋');
  git(clone, 'push', '-q', '-u', 'origin', 'dev');
  git(root, 'fetch', '-q');
  await createProject(request, '브랜치프로젝트', { dir: root });

  const panel = await openGit(page, '브랜치프로젝트');
  await expect(panel.getByTestId('branch-button')).toContainText('main');
  await expect(panel.getByTestId('tracking')).toContainText('origin/main');

  // dirty tree blocks the switch and says why
  write(root, 'a.txt', 'local edit\n');
  await panel.getByTestId('branch-button').click();
  const popup = page.getByTestId('branch-popup');
  await expect(popup.getByTestId('branch-local-main')).toBeVisible();
  await popup.getByTestId('branch-remote-origin/dev').click();
  await expect(popup).toContainText('먼저 커밋하세요');
  expect(git(root, 'branch', '--show-current').trim()).toBe('main');
  git(root, 'checkout', '-q', '--', 'a.txt');

  // clean: switching creates a local tracking branch
  await popup.getByTestId('branch-remote-origin/dev').click();
  await expect(panel.getByTestId('branch-button')).toContainText('dev');
  expect(git(root, 'branch', '--show-current').trim()).toBe('dev');
  expect(git(root, 'rev-parse', '--abbrev-ref', '@{u}').trim()).toBe('origin/dev');
  await expect(panel.getByTestId('tracking')).toContainText('origin/dev');

  // new branch from the popup
  await panel.getByTestId('branch-button').click();
  await page.getByTestId('branch-new').click();
  await page.getByTestId('branch-form').getByLabel('입력').fill('feat/x');
  await page.getByTestId('branch-form').getByRole('button', { name: '확인' }).click();
  await expect(panel.getByTestId('branch-button')).toContainText('feat/x');
  expect(git(root, 'branch', '--show-current').trim()).toBe('feat/x');
  await expect(panel.getByTestId('tracking')).toContainText('추적 대상 없음');

  // rename it from its menu
  await panel.getByTestId('branch-button').click();
  const row = page.getByTestId('branch-popup').getByTestId('branch-local-feat/x');
  await row.getByRole('button', { name: '브랜치 메뉴' }).click();
  await page.getByRole('menuitem', { name: '이름 변경' }).click();
  await page.getByTestId('branch-form').getByLabel('입력').fill('feat/y');
  await page.getByTestId('branch-form').getByRole('button', { name: '확인' }).click();
  await expect(page.getByTestId('branch-popup').getByTestId('branch-local-feat/y')).toBeVisible();
  expect(git(root, 'branch', '--list', 'feat/x').trim()).toBe('');

  // cannot delete the current branch (no delete item); switch to main, then delete feat/y
  await page.getByTestId('branch-popup').getByTestId('branch-local-main').click();
  await expect(panel.getByTestId('branch-button')).toContainText('main');
  await panel.getByTestId('branch-button').click();
  const row2 = page.getByTestId('branch-popup').getByTestId('branch-local-feat/y');
  await row2.getByRole('button', { name: '브랜치 메뉴' }).click();
  // feat/y has commits no other branch has: git asks for the plain delete first, then for the forced one
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('menuitem', { name: '삭제' }).click();
  await expect.poll(() => git(root, 'branch', '--list', 'feat/y').trim()).toBe('');
});

test('push dialog: pick another remote branch, behind remote blocks until force, force-with-lease', async ({ page, request }) => {
  test.setTimeout(120_000);
  const { root, remote } = repoWithRemote('푸시대상');
  write(root, 'b.txt', 'b\n'); git(root, 'add', '.'); git(root, 'commit', '-q', '-m', '두번째');
  write(root, 'c.txt', 'unique-c-line\n'); git(root, 'add', '.'); git(root, 'commit', '-q', '-m', '세번째');
  await createProject(request, '푸시대상프로젝트', { dir: root });

  const panel = await openGit(page, '푸시대상프로젝트');
  await panel.getByTestId('open-push').click();
  const dlg = page.getByTestId('push-dialog');
  await expect(dlg).toContainText('커밋 2개');
  // outgoing commit → its file → before/after
  await dlg.getByTestId('commit-row').first().click();
  await dlg.getByText('c.txt', { exact: true }).click();
  await expect(dlg).toContainText('unique-c-line');

  // push to a different remote branch name: it is new there, and becomes the tracked target
  const branchInput = dlg.getByLabel('푸시할 원격 브랜치');
  await branchInput.fill('release');
  await branchInput.press('Enter');
  await expect(dlg.getByTestId('push-new-branch')).toBeVisible();
  await expect(dlg).toContainText('커밋 2개'); // new remote branch: commits no remote branch has yet
  await dlg.getByRole('button', { name: /^푸시 \(/ }).click();
  await expect.poll(() => git(remote, 'branch', '--list', 'release').trim()).toContain('release');
  expect(git(root, 'rev-parse', '--abbrev-ref', '@{u}').trim()).toBe('origin/release');

  // someone else moves main; our main is now behind → a normal push is refused up front
  const clone = cloneOf(remote, '푸시대상');
  write(clone, 'z.txt', 'z\n'); git(clone, 'add', '.'); git(clone, 'commit', '-q', '-m', '다른 사람'); git(clone, 'push', '-q');
  git(root, 'fetch', '-q');
  write(root, 'd.txt', 'd\n'); git(root, 'add', '.'); git(root, 'commit', '-q', '-m', '네번째');
  await panel.getByTestId('open-push').click();
  const dlg2 = page.getByTestId('push-dialog');
  const input2 = dlg2.getByLabel('푸시할 원격 브랜치');
  await input2.fill('main'); await input2.press('Enter');
  await expect(dlg2.getByTestId('push-behind')).toContainText('1개');
  const pushBtn = dlg2.getByRole('button', { name: /^푸시 \(/ });
  await expect(pushBtn).toBeDisabled();
  await dlg2.getByLabel(/강제 푸시/).check();
  await expect(pushBtn).toBeEnabled();
  let warned = '';
  page.once('dialog', (d) => { warned = d.message(); void d.accept(); });
  await pushBtn.click();
  await expect.poll(() => git(remote, 'log', '-1', '--format=%s', 'main').trim()).toBe('네번째');
  expect(warned).toContain('--force-with-lease');
});

test('pull dialog: diverged needs merge/rebase; conflict → banner, resolve in the tab, abort', async ({ page, request }) => {
  test.setTimeout(150_000);
  const { root, remote } = repoWithRemote('풀대화');
  const clone = cloneOf(remote, '풀대화');
  write(clone, 'a.txt', 'theirs\n'); git(clone, 'commit', '-q', '-am', '상대 a수정'); git(clone, 'push', '-q');
  write(root, 'a.txt', 'mine\n'); git(root, 'commit', '-q', '-am', '내 a수정');
  await createProject(request, '풀대화프로젝트', { dir: root });

  const panel = await openGit(page, '풀대화프로젝트');
  await panel.getByRole('button', { name: 'fetch', exact: true }).click();
  await expect(panel.getByTestId('git-note')).toContainText('↓1');
  await panel.getByTestId('open-pull').click();
  const dlg = page.getByTestId('pull-dialog');
  await expect(dlg).toContainText('받을 커밋 1개');
  await expect(dlg.getByTestId('pull-diverged')).toContainText('1개');
  const pullBtn = dlg.getByRole('button', { name: /^풀 \(/ });
  await dlg.getByLabel('fast-forward만').check();
  await expect(pullBtn).toBeDisabled();
  await dlg.getByLabel(/merge \(합치기\)/).check();
  await expect(pullBtn).toBeEnabled();
  await pullBtn.click();

  // same line changed on both sides → conflict
  const banner = panel.getByTestId('operation-banner');
  await expect(banner).toContainText('merge 진행 중');
  await expect(banner).toContainText('충돌 파일 1개');
  await expect(panel.getByTestId('git-note')).toContainText('충돌이 발생했습니다');

  // abort goes back to before the pull
  page.once('dialog', (d) => void d.accept());
  await panel.getByTestId('operation-abort').click();
  await expect(banner).toHaveCount(0);
  expect(fs.existsSync(path.join(root, '.git', 'MERGE_HEAD'))).toBe(false);
  expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf-8').replace(/\r\n/g, '\n')).toBe('mine\n');

  // pull again, resolve with "my side", commit finishes the merge
  await panel.getByTestId('open-pull').click();
  await page.getByTestId('pull-dialog').getByRole('button', { name: /^풀 \(/ }).click();
  await expect(banner).toContainText('충돌 파일 1개');
  await panel.getByText('a.txt').first().click();
  await panel.getByTestId('conflict-bar').getByRole('button', { name: '내 쪽 쓰기' }).click();
  await expect(banner).toContainText('충돌을 모두 해결했습니다');
  expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf-8').replace(/\r\n/g, '\n')).toBe('mine\n');
  await panel.getByPlaceholder('커밋 메시지').fill('merge 마무리');
  await panel.getByRole('button', { name: '커밋', exact: true }).click();
  await expect(banner).toHaveCount(0);
  expect(git(root, 'log', '-1', '--format=%s').trim()).toBe('merge 마무리');
  expect(git(root, 'log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2);
  expect(git(root, 'status', '--porcelain').trim()).toBe('');
});

test('several repositories in one project: chips, nested repo hidden, init, per-repo account', async ({ page, request }) => {
  test.setTimeout(120_000);
  // project root is a repo itself AND be/ fe/ are repos of their own
  const root = makeProjectDir('다중');
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'root.txt', 'r\n'); git(root, 'add', '.'); git(root, 'commit', '-q', '-m', '루트 커밋');
  for (const sub of ['be', 'fe']) {
    fs.mkdirSync(path.join(root, sub));
    git(path.join(root, sub), 'init', '-q', '-b', 'main');
    write(path.join(root, sub), `${sub}.txt`, `${sub}\n`);
  }
  git(path.join(root, 'fe'), 'checkout', '-q', '-b', 'fe-work');
  fs.mkdirSync(path.join(root, 'mobile')); // not a repo yet
  await createProject(request, '다중프로젝트', { dir: root });

  const panel = await openGit(page, '다중프로젝트');
  const bar = panel.getByTestId('repo-bar');
  await expect(bar.getByTestId('repo-chip-root')).toBeVisible();
  await expect(bar.getByTestId('repo-chip-be')).toBeVisible();
  await expect(bar.getByTestId('repo-chip-fe')).toContainText('fe-work');
  // root repo does not list the files of the repos nested in it
  await bar.getByTestId('repo-chip-root').click();
  await expect(panel).toContainText('변경된 파일이 없습니다');
  await bar.getByTestId('repo-chip-be').click();
  await expect(panel).toContainText('be.txt');

  // a folder without git can be turned into a repo
  await panel.getByRole('button', { name: '＋ 저장소' }).click();
  const init = page.getByTestId('init-dialog');
  await expect(init).toContainText('이미 저장소');
  await init.getByRole('checkbox', { name: 'mobile' }).check();
  await init.getByRole('button', { name: /저장소 만들기/ }).click();
  await expect(bar.getByTestId('repo-chip-mobile')).toBeVisible();
  expect(fs.existsSync(path.join(root, 'mobile', '.git'))).toBe(true);

  // register an account and apply it to be only
  await bar.getByTestId('repo-chip-be').click();
  await panel.getByTestId('identity').click();
  const acc = page.getByTestId('accounts-dialog');
  // "find on this PC": host + user from the credential file, and the token is never shown
  await acc.getByTestId('account-find').click();
  const found = acc.getByTestId('account-found');
  await expect(found.getByTestId('found-login')).toContainText('e2euser');
  await expect(found.getByTestId('found-ssh')).toContainText('id_e2e');
  await expect(page.locator('body')).not.toContainText('SECRETTOKEN123');
  await found.getByTestId('found-login').getByRole('button', { name: '이 계정으로 추가' }).click();
  const prefilled = acc.getByTestId('account-form');
  await expect(prefilled.getByLabel('로그인 계정')).toHaveValue('e2euser');
  await expect(prefilled.getByLabel('호스트')).toHaveValue('git.corp.test');
  await prefilled.getByRole('button', { name: '취소' }).click();

  await acc.getByTestId('account-add').click();
  const form = acc.getByTestId('account-form');
  // simple path: URL + account name; the host is taken from the URL
  await form.getByLabel('저장소 주소').fill('https://git.corp.test/kim/app.git');
  await form.getByLabel('로그인 계정').fill('kim');
  await expect(form.getByLabel('호스트')).toHaveValue('git.corp.test');
  await form.getByText('고급').click();
  await form.getByLabel('작성자 이름').fill('Kim Dev');
  await form.getByLabel('작성자 이메일').fill('kim@corp.test');
  await form.getByRole('button', { name: '저장' }).click();
  await expect(acc.getByTestId('account-row')).toContainText('kim@corp.test');
  await expect(acc.getByTestId('account-row')).toContainText('kim@git.corp.test');
  // only "be" is ticked (the current repo)
  await acc.getByTestId('account-row').getByRole('button', { name: '선택한 저장소에 적용' }).click();
  await expect(acc).toContainText('1개 저장소에 적용했습니다');
  expect(git(path.join(root, 'be'), 'config', '--local', 'user.email').trim()).toBe('kim@corp.test');
  expect(git(path.join(root, 'be'), 'config', '--local', 'credential.https://git.corp.test.username').trim()).toBe('kim');
  expect(() => git(path.join(root, 'fe'), 'config', '--local', 'user.email')).toThrow();
  await expect(acc.getByTestId('account-repo').filter({ has: page.getByText('be', { exact: true }) })).toContainText('이 저장소 설정');

  // clear restores the global identity for be
  await acc.getByRole('button', { name: '선택 저장소 계정 설정 지우기' }).click();
  await expect(acc).toContainText('지웠습니다');
  expect(() => git(path.join(root, 'be'), 'config', '--local', 'user.email')).toThrow();
});

test('project without a repository: the tab offers to create one', async ({ page, request }) => {
  const root = makeProjectDir('저장소없음');
  fs.mkdirSync(path.join(root, 'api'));
  await createProject(request, '저장소없음프로젝트', { dir: root });
  await page.goto('/');
  await page.getByTestId('project-저장소없음프로젝트').click();
  await page.getByRole('tab', { name: 'Git' }).click();
  await page.getByRole('button', { name: 'Git 저장소 만들기' }).click();
  const init = page.getByTestId('init-dialog');
  await init.getByRole('checkbox', { name: '(프로젝트 루트)' }).check();
  await init.getByRole('button', { name: /저장소 만들기 \(1\)/ }).click();
  await expect(page.getByTestId('git-panel')).toBeVisible();
  expect(fs.existsSync(path.join(root, '.git'))).toBe(true);
});

test('header branch chip: shows the branch next to the path, IntelliJ-style popup switches, groups folders, lists recent, opens push', async ({ page, request }) => {
  test.setTimeout(120_000);
  const { root } = repoWithRemote('헤더브랜치');
  git(root, 'branch', 'develop');
  git(root, 'branch', 'hotfix/a');
  git(root, 'checkout', '-q', 'develop');
  git(root, 'checkout', '-q', 'main');
  await createProject(request, '헤더브랜치프로젝트', { dir: root });

  await page.goto('/');
  await page.getByTestId('project-헤더브랜치프로젝트').click();
  const chip = page.getByTestId('header-branch');
  await expect(page.getByTestId('header-branch-name')).toHaveText('main');

  // popup: quick actions, recent, folder grouping
  await chip.click();
  const popup = page.getByTestId('branch-popup');
  await expect(popup.getByTestId('branch-actions')).toBeVisible();
  await expect(popup.getByTestId('branch-recent-develop')).toBeVisible();
  await expect(popup.getByTestId('branch-folder-hotfix')).toBeVisible();
  await expect(popup.getByTestId('branch-local-hotfix/a')).toContainText('a');
  await popup.getByTestId('branch-folder-hotfix').click();
  await expect(popup.getByTestId('branch-local-hotfix/a')).toHaveCount(0);
  // search shows full names flat, actions hide
  await popup.getByLabel('브랜치 검색').fill('hot');
  await expect(popup.getByTestId('branch-local-hotfix/a')).toContainText('hotfix/a');
  await expect(popup.getByTestId('branch-actions')).toHaveCount(0);
  await popup.getByLabel('브랜치 검색').fill('');

  // the chip toggles the popup closed
  await chip.click();
  await expect(popup).toHaveCount(0);

  // switch from the recent section
  await chip.click();
  await popup.getByTestId('branch-recent-develop').click();
  await expect(page.getByTestId('header-branch-name')).toHaveText('develop');
  expect(git(root, 'branch', '--show-current').trim()).toBe('develop');

  // Git tab follows a switch made in the header
  await page.getByRole('tab', { name: 'Git' }).click();
  const panel = page.getByTestId('git-panel');
  await expect(panel.getByTestId('branch-button')).toContainText('develop');
  await chip.click();
  await page.getByTestId('branch-popup').getByTestId('branch-local-main').click();
  await expect(page.getByTestId('header-branch-name')).toHaveText('main');
  await expect(panel.getByTestId('branch-button')).toContainText('main');

  // push action opens the push dialog from any tab
  await page.getByRole('tab', { name: '터미널' }).click();
  await chip.click();
  await page.getByTestId('branch-action-push').click();
  await expect(page.getByTestId('branch-popup')).toHaveCount(0);
  await expect(page.getByTestId('push-dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // commit action jumps to the Git tab
  await chip.click();
  await page.getByTestId('branch-action-commit').click();
  await expect(page.getByRole('tab', { name: 'Git' })).toHaveAttribute('aria-selected', 'true');
});

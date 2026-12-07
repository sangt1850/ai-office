import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createProject, deleteAllProjects, makeProjectDir } from './helpers';

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: GIT_ENV, stdio: 'pipe' }).toString();

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

test('git tab: changes, before/after diff, commit, push, fetch, pull, history', async ({ page, request }) => {
  test.setTimeout(120_000);
  const root = makeProjectDir('깃탭');
  const remote = makeProjectDir('깃탭-remote');
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, 'a.txt'), 'old line\nkeep\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', '첫 커밋');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(root, 'a.txt'), 'new line\nkeep\n');
  fs.writeFileSync(path.join(root, 'b.txt'), 'brand new\n');
  await createProject(request, '깃탭프로젝트', { dir: root });

  await page.goto('/');
  await page.getByTestId('project-깃탭프로젝트').click();
  await page.getByRole('tab', { name: 'Git' }).click();
  const panel = page.getByTestId('git-panel');
  await expect(panel).toContainText('main');
  await expect(panel).toContainText('변경 2개');

  // before/after diff of a modified file
  await panel.getByText('a.txt').click();
  await expect(panel).toContainText('old line');
  await expect(panel).toContainText('new line');

  // commit only a.txt (uncheck b.txt); the message is required
  await panel.getByRole('checkbox').nth(2).uncheck(); // [0]=select all, [1]=a.txt, [2]=b.txt
  const commitBtn = panel.getByRole('button', { name: '커밋', exact: true });
  await expect(commitBtn).toBeDisabled();
  await panel.getByPlaceholder('커밋 메시지').fill('a.txt 수정');
  await commitBtn.click();
  await expect(panel).toContainText('변경 1개');
  await expect(panel).toContainText('↑1');
  expect(git(root, 'log', '-1', '--format=%s').trim()).toBe('a.txt 수정');
  expect(git(root, 'status', '--porcelain')).toContain('?? b.txt');

  // push dialog: target, outgoing commit, its files
  await panel.getByTestId('open-push').click();
  const push = page.getByTestId('push-dialog');
  await expect(push).toContainText('커밋 1개');
  await expect(push.getByLabel('푸시할 원격', { exact: true })).toHaveValue('origin');
  await expect(push.getByLabel('푸시할 원격 브랜치', { exact: true })).toHaveValue('main');
  await push.getByTestId('commit-row').first().click();
  await push.getByText('a.txt', { exact: true }).click();
  await expect(push).toContainText('old line');
  await push.getByRole('button', { name: /^푸시 \(1\)/ }).click();
  await expect(panel.getByTestId('open-push')).not.toContainText('↑');
  expect(git(remote, 'log', '-1', '--format=%s', 'main').trim()).toBe('a.txt 수정');

  // someone else pushes: fetch shows ↓1, pull brings it in
  const other = makeProjectDir('깃탭-other');
  git(other, 'clone', '-q', '-b', 'main', remote, 'c');
  const clone = path.join(other, 'c');
  fs.writeFileSync(path.join(clone, 'c.txt'), 'from other\n');
  git(clone, 'add', '.');
  git(clone, 'commit', '-q', '-m', '다른 사람 커밋');
  git(clone, 'push', '-q');
  await panel.getByRole('button', { name: 'fetch', exact: true }).click();
  await expect(panel.getByTestId('git-note')).toContainText('↓1');
  await panel.getByTestId('open-pull').click();
  const pull = page.getByTestId('pull-dialog');
  await expect(pull).toContainText('받을 커밋 1개');
  await pull.getByRole('button', { name: /^풀 \(1\)/ }).click();
  await expect(panel.getByTestId('open-pull')).not.toContainText('↓');
  expect(fs.existsSync(path.join(root, 'c.txt'))).toBe(true);

  // history: commit list, details, per-file diff of a commit
  await panel.getByRole('button', { name: '로그', exact: true }).click();
  await expect(panel).toContainText('다른 사람 커밋');
  await panel.getByText('a.txt 수정').click();
  await panel.getByText('a.txt', { exact: true }).click();
  await expect(panel).toContainText('old line');
  await expect(panel).toContainText('new line');
});

test('git tab: pushing a new branch asks before creating the remote branch', async ({ page, request }) => {
  test.setTimeout(90_000);
  const root = makeProjectDir('깃신규');
  const remote = makeProjectDir('깃신규-remote');
  git(remote, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, 'a.txt'), '1\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', '첫 커밋');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'feature');
  fs.writeFileSync(path.join(root, 'a.txt'), '2\n');
  git(root, 'commit', '-q', '-am', '기능');
  await createProject(request, '깃신규프로젝트', { dir: root });

  await page.goto('/');
  await page.getByTestId('project-깃신규프로젝트').click();
  await page.getByRole('tab', { name: 'Git' }).click();
  const panel = page.getByTestId('git-panel');
  await expect(panel).toContainText('feature');

  // the dialog shows that the branch is new on the remote, then creates it and tracks it
  await panel.getByTestId('open-push').click();
  const push = page.getByTestId('push-dialog');
  await expect(push.getByTestId('push-new-branch')).toBeVisible();
  await expect(push).toContainText('커밋 1개');
  await push.getByRole('button', { name: '취소' }).click();
  expect(git(remote, 'branch', '--list', 'feature').trim()).toBe('');

  await panel.getByTestId('open-push').click();
  await page.getByTestId('push-dialog').getByRole('button', { name: /^푸시 \(1\)/ }).click();
  await expect.poll(() => git(remote, 'branch', '--list', 'feature').trim()).toContain('feature');
  expect(git(root, 'rev-parse', '--abbrev-ref', '@{u}').trim()).toBe('origin/feature');
  await expect(panel.getByTestId('tracking')).toContainText('origin/feature');
});

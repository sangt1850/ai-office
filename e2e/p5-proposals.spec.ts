import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_CFG, ROOT, createProject, deleteAllProjects, openScreen } from './helpers';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

function installTranscripts(rootPath: string) {
  const native = process.platform === 'win32' ? rootPath.replace(/\//g, '\\') : rootPath;
  const dir = path.join(CLAUDE_CFG, 'projects', native.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  // the recorded sample ends right after the correction; append Claude acting on it (a Read) so it counts
  const actOn = JSON.stringify({ sessionId: '11111111-2222-4333-8444-555555555555', type: 'assistant', timestamp: '2026-11-26T01:00:40.000Z', message: { id: 'msg_x', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_fix', name: 'Read', input: { file_path: 'C:\\work\\shop\\package.json' } }] } });
  const text = (fs.readFileSync(path.join(ROOT, 'fixtures', 'transcripts', 'sample.jsonl'), 'utf-8').replace(/\n?$/, '\n') + actOn + '\n')
    .replace(/2026-11-26T01:00:/g, `${new Date().toISOString().slice(0, 13)}:00:`);
  fs.writeFileSync(path.join(dir, '11111111-2222-4333-8444-555555555555.jsonl'), text);
  fs.writeFileSync(path.join(dir, '22222222-2222-4333-8444-555555555555.jsonl'), text);
}

test('proposals: scan, badges, evidence link, chat draft, approve, reject, hook proposal, Claude rewrite', async ({ page, request }) => {
  const p = await createProject(request, '래칫테스트', { harnessMode: 'team' });
  fs.writeFileSync(path.join(p.rootPath, 'pnpm-lock.yaml'), '');
  fs.writeFileSync(path.join(p.rootPath, 'CLAUDE.md'), '# shop\n\n## 규칙\n- DTO는 dto에\n');
  installTranscripts(p.rootPath);
  await createProject(request, '조용한프로젝트');

  await page.goto('/');
  await openScreen(page, '제안함');
  await expect(page.getByRole('heading', { name: '제안함' })).toBeVisible();
  // heuristic signals are only patterns: no open proposal, no badge
  await expect(page.getByTestId('nav-badge-proposals')).toHaveCount(0);
  await page.getByTestId('tab-pattern').click();
  await expect(page.getByTestId('proposal-item')).toHaveCount(4);
  await page.getByRole('button', { name: '열린 제안' }).click();
  await expect(page.getByTestId('proposal-item')).toHaveCount(0);
  for (const t of ['npm 사용으로 실패 반복', 'git push', '사용자 정정', '검사 실패']) {
    await page.getByTestId('tab-pattern').click();
    await page.getByTestId('proposal-item').filter({ hasText: t }).click();
    await page.getByTestId('pattern-promote').click();
  }
  await expect(page.getByRole('button', { name: '열린 제안' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('proposal-item')).toHaveCount(4);
  await expect(page.getByTestId('nav-badge-proposals')).toHaveText('4');
  await expect(page.getByTestId('project-proposals-래칫테스트')).toHaveText('제안 4');

  // repeated npm error → rule proposal
  await page.getByTestId('proposal-item').filter({ hasText: 'npm 사용으로 실패 반복' }).click();
  await expect(page.getByTestId('proposal-title')).toHaveText('npm 사용으로 실패 반복');
  await expect(page.getByTestId('proposal-evidence')).toContainText('npm ERR! use pnpm');
  await expect(page.getByTestId('proposal-diff')).toContainText('+ - 패키지 매니저는 pnpm만 사용한다 (npm, yarn 금지)');

  // evidence link opens the runs tab on that session
  await page.getByRole('button', { name: '기록 보기' }).first().click();
  await expect(page.getByRole('tab', { name: '실행기록' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('run-title')).toHaveText('회원 탈퇴 기능 추가해줘');
  await openScreen(page, '제안함');
  await page.getByTestId('proposal-item').filter({ hasText: 'npm 사용으로 실패 반복' }).click();

  // refine via chat (fake model appends a line) → custom draft
  const panel = page.getByTestId('assist-panel');
  await panel.getByLabel('요청 입력').fill('yarn도 금지라고 적어줘');
  await panel.getByRole('button', { name: '보내기' }).click();
  await expect(page.getByText('대화로 고친 초안')).toBeVisible();
  await expect(page.getByTestId('proposal-diff')).toContainText('(Claude) yarn도 금지라고 적어줘');

  // approve → dialog shows team warning → applied
  await page.getByRole('button', { name: '승인하고 적용' }).click();
  await expect(page.getByRole('dialog').getByRole('note')).toContainText('커밋 대상');
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.readFileSync(path.join(p.rootPath, 'CLAUDE.md'), 'utf-8')).toContain('(Claude) yarn도 금지라고 적어줘');
  await expect(page.getByTestId('proposal-item')).toHaveCount(3);
  await expect(page.getByTestId('nav-badge-proposals')).toHaveText('3');

  // repeated denial of git push → hook proposal
  await page.getByTestId('proposal-item').filter({ hasText: 'git push' }).click();
  await expect(page.getByTestId('proposal-diff')).toContainText('aioffice:guard-dangerous');
  await expect(page.getByRole('button', { name: 'Claude로 다시 쓰기' })).toBeHidden();
  await page.getByRole('button', { name: '승인하고 적용' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '적용' }).click();
  await expect.poll(() => fs.readFileSync(path.join(p.rootPath, '.claude', 'settings.local.json'), 'utf-8')).toContain('aioffice:guard-dangerous');

  // correction → no placeholder line, approve disabled until Claude writes the rule (fake classifier)
  await page.getByTestId('proposal-item').filter({ hasText: '사용자 정정' }).click();
  await expect(page.getByTestId('proposal-evidence')).toContainText('→ 이후: Read');
  await expect(page.getByTestId('proposal-nodraft')).toBeVisible();
  await expect(page.getByTestId('proposal-diff')).not.toContainText('정리해 주세요');
  await expect(page.getByRole('button', { name: '승인하고 적용' })).toBeDisabled();
  await page.getByRole('button', { name: 'Claude로 규칙 쓰기' }).click();
  await expect(page.getByTestId('proposal-nodraft')).toBeHidden();
  await expect(page.getByRole('button', { name: '승인하고 적용' })).toBeEnabled();
  await expect(page.getByTestId('proposal-title')).toHaveText('Claude가 분류한 제목');
  await expect(page.getByTestId('proposal-diff')).toContainText('Claude가 쓴 규칙: 패키지 매니저는 pnpm만 쓴다');

  // reject the gate proposal with a reason
  await page.getByTestId('proposal-item').filter({ hasText: '검사 실패' }).click();
  await page.getByRole('button', { name: '거절', exact: true }).click();
  await page.getByLabel('거절 이유').fill('테스트 게이트로 충분');
  await page.getByRole('button', { name: '거절 확정' }).click();
  await expect(page.getByTestId('proposal-item')).toHaveCount(1);

  // processed tab shows applied / rejected with details
  await page.getByRole('button', { name: '처리됨' }).click();
  await expect(page.getByTestId('proposal-item')).toHaveCount(3);
  await page.getByTestId('proposal-item').filter({ hasText: '거절됨' }).click();
  await expect(page.getByText('테스트 게이트로 충분 · 같은 신호로 다시 제안하지 않습니다')).toBeVisible();
  await page.getByTestId('proposal-item').filter({ hasText: 'npm 사용으로' }).click();
  await expect(page.getByText(/적용됨 · 변경 #\d+/)).toBeVisible();

  // rescanning proposes nothing new; project filter chip works
  await page.getByRole('button', { name: '지금 분석' }).click();
  await expect(page.getByText('새 제안이 없습니다')).toBeVisible();
  await page.getByRole('button', { name: '열린 제안' }).click();
  await page.getByRole('group', { name: '범위' }).getByRole('button', { name: '래칫테스트' }).click();
  await expect(page.getByTestId('proposal-item')).toHaveCount(1);

  // history records proposal source
  await page.getByTestId('project-래칫테스트').click();
  await page.getByRole('tab', { name: '하네스' }).click();
  await page.getByTestId('harness-nav-history').click();
  await expect(page.getByTestId('history-item').first()).toContainText('제안');
});

test('proposals empty state', async ({ page, request }) => {
  await deleteAllProjects(request);
  await createProject(request, '깨끗함');
  await page.goto('/');
  await openScreen(page, '제안함');
  await expect(page.getByText(/열린 제안이 없습니다\. 실행기록에서 장면을 골라/)).toBeVisible();
});

test('a crashing hook (script gone) shows up as a proposal and is removed from the global settings after approval', async ({ page, request }) => {
  await deleteAllProjects(request);
  const p = await createProject(request, '훅실패', { statusHook: false });
  const settingsFile = path.join(CLAUDE_CFG, 'settings.json');
  const original = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf-8') : null;
  const missing = path.join(CLAUDE_CFG, 'gone-widget', 'hook.js');
  const base = original ? JSON.parse(original) as Record<string, unknown> : {};
  fs.writeFileSync(settingsFile, JSON.stringify({ ...base, model: 'sonnet', hooks: {
    PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${missing}" PreToolUse` }] }],
    Stop: [{ hooks: [{ type: 'command', command: `node "${missing}" Stop` }] }],
  } }, null, 2));
  const native = process.platform === 'win32' ? p.rootPath.replace(/\//g, '\\') : p.rootPath;
  const dir = path.join(CLAUDE_CFG, 'projects', native.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date().toISOString();
  const crash = (ev: string) => JSON.stringify({ type: 'attachment', timestamp: at, attachment: { type: 'hook_non_blocking_error', hookEvent: ev, hookName: ev, command: `node "${missing}" ${ev}`, exitCode: 1, stdout: '', stderr: `Failed with non-blocking status code: node:internal\r\n  throw err;\r\n\r\nError: Cannot find module '${missing}'\r\n    at x` } });
  fs.writeFileSync(path.join(dir, '44444444-2222-4333-8444-555555555555.jsonl'), [JSON.stringify({ type: 'user', timestamp: at, message: { role: 'user', content: '해줘' } }), crash('PreToolUse'), crash('PreToolUse'), crash('Stop')].join('\n') + '\n');

  try {
    await page.goto('/');
    await openScreen(page, '제안함');
    const item = page.getByTestId('proposal-item').filter({ hasText: '훅 스크립트가 없어 매번 실패' });
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('훅 삭제');
    await item.click();
    await expect(page.getByText('훅실패 · 볼 수 없었음 · 훅 실행 실패 3회')).toBeVisible();
    await expect(page.getByTestId('proposal-evidence')).toContainText(`PreToolUse 훅 실패: Error: Cannot find module`);
    await expect(page.getByText('전역 설정에서 이 훅 삭제 (스크립트 파일이 없음)')).toBeVisible();
    await expect(page.getByTestId('proposal-diff')).toContainText('gone-widget');

    // the run timeline shows the crash too
    await page.getByRole('button', { name: '기록 보기' }).first().click();
    await expect(page.getByText(/PreToolUse 훅 실패/).first()).toBeVisible();
    await openScreen(page, '제안함');
    await page.getByTestId('proposal-item').filter({ hasText: '훅 스크립트가 없어 매번 실패' }).click();

    await page.getByRole('button', { name: '승인하고 적용' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('전역 · 모든 프로젝트')).toBeVisible();
    await dialog.getByRole('button', { name: '적용' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => fs.readFileSync(settingsFile, 'utf-8')).not.toContain('gone-widget');
    const after = JSON.parse(fs.readFileSync(settingsFile, 'utf-8')) as Record<string, unknown>;
    expect(after['model']).toBe('sonnet');
    expect(after['hooks']).toBeUndefined();
    await expect(page.getByTestId('proposal-item').filter({ hasText: '훅 스크립트가 없어' })).toHaveCount(0);
  } finally {
    if (original === null) fs.rmSync(settingsFile, { force: true });
    else fs.writeFileSync(settingsFile, original);
  }
});

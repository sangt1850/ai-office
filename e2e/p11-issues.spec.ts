import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, createProject, deleteAllProjects } from './helpers';

const FIX = path.join(ROOT, 'fixtures', 'logs');

test.beforeAll(async ({ request }) => {
  await deleteAllProjects(request);
});

test('error issues: caution banner, log sources, grouping, filters, preview & masking, Claude, regression, terminal', async ({ page, request }) => {
  test.setTimeout(120_000);
  const proj = await createProject(request, '크롬');
  const logs = path.join(proj.rootPath, 'web-api', 'storage', 'logs', 'node01');
  fs.mkdirSync(logs, { recursive: true });
  fs.copyFileSync(path.join(FIX, 'crm-error.log'), path.join(logs, 'project-error.log'));
  fs.copyFileSync(path.join(FIX, 'crm-jdbc.log'), path.join(logs, 'project-jdbc.log'));

  await page.addInitScript(() => { try { localStorage.removeItem('aio.issues.bannerClosed'); } catch { /* ignore */ } });
  await page.goto('/');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '오류 이슈' }).click();
  const view = page.getByTestId('issues-view');

  // Caution banner: close and bring back
  const banner = view.getByTestId('issues-banner');
  await expect(banner).toContainText('고객 정보');
  await expect(banner).toContainText('Anthropic');
  await banner.getByRole('button', { name: '닫기' }).click();
  await expect(banner).toHaveCount(0);
  await view.getByRole('button', { name: '주의사항' }).click();
  await expect(view.getByTestId('issues-banner')).toBeVisible();
  await expect(view.getByText('열린 이슈가 없습니다')).toBeVisible();

  // Register the suggested log files, reading what is already in them
  await view.getByRole('button', { name: '로그 출처 관리' }).click();
  const panel = view.getByTestId('sources-panel');
  const sugg = panel.getByTestId('source-suggestions');
  await expect(sugg).toContainText('project-error.log');
  await expect(sugg).toContainText('에러 전용');
  await panel.getByRole('checkbox', { name: /최근 2MB도 읽기/ }).check();
  await sugg.locator('li').filter({ hasText: 'project-error.log' }).getByRole('button', { name: '추가' }).click();
  await sugg.locator('li').filter({ hasText: 'project-jdbc.log' }).getByRole('button', { name: '추가' }).click();
  await expect(panel.getByTestId('source-row')).toHaveCount(2);
  await panel.getByLabel('로그 파일 경로').fill('nope.log');
  await panel.getByRole('button', { name: '등록' }).click();
  await expect(panel.getByRole('alert')).toContainText('파일이 없습니다');
  await view.getByRole('button', { name: '로그 출처 관리' }).click();

  // Grouped issues
  const rows = view.getByTestId('issue-row');
  await expect(rows).toHaveCount(5, { timeout: 20_000 });
  await expect(rows.filter({ hasText: 'SQLTransientConnectionException' })).toContainText('2회');
  await expect(rows.filter({ hasText: 'PSQLException' })).toContainText('2회');
  await view.getByRole('button', { name: 'SQL·DB', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await view.getByRole('button', { name: '시작 실패', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Port 6301');
  await view.getByRole('button', { name: '전체', exact: true }).click();
  await view.getByLabel('이슈 검색').fill('NullPointer');
  await expect(rows).toHaveCount(1);

  // Detail: masked sample
  await rows.first().click();
  const detail = view.getByTestId('issue-detail');
  await expect(detail).toContainText('MemberService.normalize(MemberService.java:210)');
  await expect(detail.getByTestId('issue-sample')).toContainText('<EMAIL>');
  await expect(detail.getByTestId('issue-sample')).not.toContainText('hong.gildong@example.com');
  await expect(detail.getByTestId('issue-sample')).not.toContainText('010-1234-5678');

  // SQL issue → Claude: preview first, literal masking toggle, then a conversation
  await view.getByLabel('이슈 검색').fill('PSQLException');
  await rows.first().click();
  await expect(detail.getByTestId('issue-sql')).toContainText('UPDATE CRM.BIZ_SETTING');
  await detail.getByRole('button', { name: 'Claude에게 보여주기' }).click();
  const chat = view.getByTestId('issue-chat');
  const pv = chat.getByTestId('preview-text');
  await expect(pv).toContainText('CORP_CD = ?');
  await expect(pv).not.toContainText("'BETA'");
  await chat.getByRole('checkbox', { name: /SQL 값/ }).uncheck();
  await expect(pv).toContainText("'BETA'");
  await chat.getByRole('checkbox', { name: /SQL 값/ }).check();
  await expect(pv).not.toContainText("'BETA'");
  await expect(chat.getByTestId('send-preview')).toContainText('읽을 수 있는 폴더');
  await chat.getByRole('button', { name: '이 내용으로 질문하기' }).click();
  await chat.getByLabel('Claude에게 질문').fill('왜 실패했어?');
  await chat.getByRole('button', { name: '보내기' }).click();
  await expect(chat.getByTestId('chat-assistant')).toContainText('원인: PSQLException');
  await expect(chat.getByTestId('chat-assistant')).toContainText('읽은 폴더 1개');
  await chat.getByRole('button', { name: '대화 지우기' }).click();
  await expect(chat.getByTestId('chat-assistant')).toHaveCount(0);
  await chat.getByRole('button', { name: '닫기' }).click();

  // Resolve → a newer occurrence reopens it as a regression with a toast
  await detail.getByRole('button', { name: '해결 처리' }).click();
  await expect(detail.getByTestId('issue-status')).toHaveText('해결');
  await expect(rows).toHaveCount(0);
  const now = new Date();
  const p2 = (n: number) => String(n).padStart(2, '0');
  const ts = `${String(now.getFullYear()).slice(2)}-${p2(now.getMonth() + 1)}-${p2(now.getDate())} ${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(Math.min(59, now.getSeconds() + 2))}`;
  fs.appendFileSync(path.join(logs, 'project-jdbc.log'), `UPDATE CRM.BIZ_SETTING\n   SET PAY_DAY = 1\n WHERE CORP_CD = 'GAMMA'\n   AND CUST_CD = 'C9'\n {FAILED after 1 msec} | ${ts} ERROR 228 jdbc.sqltiming\norg.postgresql.util.PSQLException: ERROR: column "pay_day" of relation "biz_setting" does not exist\n\tat bb.crm.biz.mapper.BizSettingMapper.update(BizSettingMapper.java:31)\nSELECT 1 {executed in 1 msec} | ${ts} DEBUG 368 jdbc.sqltiming\n`);
  const toast = page.getByTestId('toast').filter({ hasText: '오류 재발' });
  await expect(toast).toContainText('PSQLException', { timeout: 20_000 });
  await toast.getByRole('button', { name: '보기' }).click();
  await expect(detail.getByTestId('issue-status')).toHaveText('열림 · 재발');
  await expect(detail.getByTestId('issue-count')).toHaveText('3회');

  // Sidebar and dashboard badges
  await expect(page.getByTestId('project-issues-크롬')).toContainText('오류 5');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '대시보드' }).click();
  await expect(page.getByTestId('dash-issues')).toContainText('열림 5');
  await page.getByTestId('dash-issues').click();
  await expect(view).toBeVisible();

  // Ignore, then open a new terminal for an issue
  await view.getByLabel('이슈 검색').fill('NullPointer');
  await rows.first().click();
  await detail.getByRole('button', { name: '무시' }).click();
  await expect(detail.getByTestId('issue-status')).toHaveText('무시');
  await view.getByLabel('이슈 검색').fill('Hikari');
  await view.getByLabel('이슈 검색').fill('SQLTransient');
  await rows.first().click();
  await detail.getByRole('button', { name: '이 이슈로 새 터미널 열기' }).click();
  await page.getByRole('dialog', { name: '이 이슈로 새 터미널 열기' }).getByRole('button', { name: '터미널 열기' }).click();
  await expect(page.getByRole('tab', { name: /터미널/ })).toHaveAttribute('aria-selected', 'true');
  const files = fs.readdirSync(path.join(proj.rootPath, '.aioffice', 'issues'));
  expect(files.length).toBe(1);
  const body = fs.readFileSync(path.join(proj.rootPath, '.aioffice', 'issues', files[0]!), 'utf-8');
  expect(body).toContain('SQLTransientConnectionException');
});

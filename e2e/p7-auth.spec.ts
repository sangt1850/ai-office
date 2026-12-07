import { test, expect } from '@playwright/test';
import { API, createProject, deleteAllProjects, openScreen } from './helpers';

test.beforeAll(async ({ request }) => {
  await deleteAllProjects(request);
  await createProject(request, '보안');
});

test.afterAll(async ({ request }) => {
  // Leave the shared E2E server open for later specs
  await request.put(`${API}/api/auth/settings`, { data: { requireLocalLogin: false, allowedIps: [], behindProxy: false } });
  await request.post(`${API}/api/auth/mode`, { data: { remote: false } });
});

test('security: admin account, mode, allowed IPs, local login, sessions', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '설정' }).click();
  await page.getByRole('tab', { name: '보안 · 원격 접속' }).click();
  const sec = page.getByTestId('security-settings');
  await expect(sec).toBeVisible();

  // Without an admin, remote mode and local login cannot be turned on
  await expect(sec.getByRole('radio', { name: /원격 허용/ })).toBeDisabled();
  await expect(sec.getByRole('checkbox', { name: '이 PC에서 접속할 때도 로그인 요구' })).toBeDisabled();
  await expect(sec.getByTestId('ip-all-warning')).toBeVisible();

  // Create the admin (mismatch first)
  await sec.getByLabel('관리자 아이디').fill('owner');
  await sec.getByLabel('새 비밀번호').fill('s3cret-pass');
  await sec.getByLabel('비밀번호 확인').fill('different');
  await expect(sec.getByText('비밀번호가 서로 다릅니다.')).toBeVisible();
  await expect(sec.getByRole('button', { name: '계정 만들기' })).toBeDisabled();
  await sec.getByLabel('비밀번호 확인').fill('s3cret-pass');
  await sec.getByRole('button', { name: '계정 만들기' }).click();
  await expect(sec.getByText('관리자 계정을 저장했습니다.')).toBeVisible();
  await expect(sec.getByText(/현재 아이디 owner/)).toBeVisible();

  // Remote mode is saved but needs a restart; switching back clears that
  await sec.getByRole('radio', { name: /원격 허용/ }).click();
  await expect(sec.getByTestId('restart-required')).toContainText('0.0.0.0');
  await expect(sec.getByRole('radio', { name: /원격 허용/ })).toHaveAttribute('aria-checked', 'true');
  await sec.getByRole('radio', { name: /로컬 전용/ }).click();
  await expect(sec.getByTestId('restart-required')).toHaveCount(0);

  // Allowed IPs: invalid entry rejected, valid one saved
  await sec.getByLabel('허용 IP').fill('not-an-ip');
  await sec.getByRole('button', { name: '허용 IP 저장' }).click();
  await expect(sec.getByRole('alert')).toContainText('잘못된 IP');
  await sec.getByLabel('허용 IP').fill('192.168.0.0/24\n100.64.0.0/10');
  await sec.getByRole('button', { name: '허용 IP 저장' }).click();
  await expect(sec.getByTestId('ip-all-warning')).toHaveCount(0);

  // Session length select
  await sec.getByLabel('로그인 유지 기간').selectOption('30');
  await expect(sec.getByLabel('로그인 유지 기간')).toHaveValue('30');

  // Require login on this PC too → the app drops to the login screen
  await sec.getByRole('checkbox', { name: '이 PC에서 접속할 때도 로그인 요구' }).click();
  const form = page.getByTestId('login-form');
  await expect(form).toBeVisible();
  await form.getByLabel('아이디').fill('owner');
  await form.getByLabel('비밀번호').fill('wrong-pass');
  await form.getByRole('button', { name: '로그인' }).click();
  await expect(form.getByRole('alert')).toContainText('맞지 않습니다');
  await form.getByLabel('비밀번호').fill('s3cret-pass');
  await form.getByRole('button', { name: '로그인' }).click();
  await expect(form).toHaveCount(0);

  // Back in the app; history shows the failed and successful logins
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: '설정' }).click();
  await page.getByRole('tab', { name: '보안 · 원격 접속' }).click();
  const events = page.getByTestId('auth-events');
  await expect(events).toContainText('로그인 실패');
  await expect(events).toContainText('로그인');
  await expect(page.getByText('로그인된 브라우저 1개')).toBeVisible();
  await page.getByRole('button', { name: '다른 세션 모두 끊기' }).click();
  await expect(page.getByText('다른 세션을 모두 끊었습니다.')).toBeVisible();
  await expect(page.getByText('로그인된 브라우저 1개')).toBeVisible();

  // Turn local login off again
  await page.getByRole('checkbox', { name: '이 PC에서 접속할 때도 로그인 요구' }).click();
  await expect(page.getByRole('checkbox', { name: '이 PC에서 접속할 때도 로그인 요구' })).not.toBeChecked();
});

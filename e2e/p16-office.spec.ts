import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { API, createProject, deleteAllProjects, sendHook } from './helpers';

test.beforeEach(async ({ request, page }) => {
  await deleteAllProjects(request);
  await page.addInitScript(() => {
    // Each test starts from default office settings and no remembered seats
    if (!sessionStorage.getItem('office-reset')) {
      localStorage.removeItem('ai-office:settings:office');
      localStorage.removeItem('ai-office:office:seats');
      sessionStorage.setItem('office-reset', '1');
    }
  });
});

async function openTerminal(request: APIRequestContext, projectId: string): Promise<string> {
  const r = await request.post(`${API}/api/projects/${projectId}/terminal`, { data: {} });
  expect(r.status()).toBe(201);
  return ((await r.json()) as { ptyId: string }).ptyId;
}

const roster = (page: Page) => page.getByTestId('office-roster');

test('office: one character per terminal, follows hook status, jumps to the terminal', async ({ page, request }) => {
  const a = await createProject(request, '오피스A');
  const t1 = await openTerminal(request, a.id);
  const t2 = await openTerminal(request, a.id);

  await page.goto('/');
  // the office menu sits above the project list
  const nav = page.getByRole('navigation', { name: '사이드바' });
  const officeBox = await nav.getByTestId('nav-office').boundingBox();
  const projectBox = await nav.getByText('프로젝트', { exact: true }).boundingBox();
  expect(officeBox!.y).toBeLessThan(projectBox!.y);

  await nav.getByTestId('nav-office').click();
  await expect(page.getByTestId('office-view')).toBeVisible();
  await expect(page.locator('[data-testid="office-view"] canvas')).toBeVisible();
  await expect(roster(page).getByRole('button')).toHaveCount(2);
  await expect(page.getByTestId('office-seat-1')).toContainText('오피스A');
  await expect(page.getByTestId('office-seat-2')).toContainText('오피스A');
  // the engine reports which character sits in each seat (office theme: people)
  await expect(page.getByTestId('office-seat-1')).toContainText(/민준|서연/);

  // t1 starts working → seat, HUD and sidebar follow
  await sendHook(request, t1, a.id, 'UserPromptSubmit');
  await expect(roster(page).locator('[data-state="working"]')).toHaveCount(1);
  await expect(page.getByTestId('office-hud')).toContainText('작업중 1');
  await expect(page.getByTestId('nav-office-working')).toContainText('작업중 1');

  // t2 asks for permission → moves to the top, red dot on the menu
  await sendHook(request, t2, a.id, 'Notification-permission_prompt');
  await expect(roster(page).getByRole('button').first()).toHaveAttribute('data-state', 'waiting');
  await expect(page.getByTestId('nav-office-waiting')).toBeVisible();
  await expect(page.getByTestId('office-hud')).toContainText('입력 대기 1');

  // seats survive a reload
  const seatsBefore = await roster(page).getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  await page.reload();
  await page.getByTestId('nav-office').click();
  await expect(page.getByTestId('office-view')).toBeVisible();
  await expect(roster(page).getByRole('button')).toHaveCount(2);
  const seatsAfter = await roster(page).getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(seatsAfter).toEqual(seatsBefore);

  // click the waiting seat → its terminal opens in the right panel, in place of the seat list
  await roster(page).getByRole('button').first().click();
  const panel = page.getByTestId('office-terminal');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('오피스A');
  await expect(panel.getByTestId('terminal-frame')).toBeVisible();
  // closing the panel brings the seat list back
  await page.getByTestId('office-terminal-close').click();
  await expect(panel).toBeHidden();
  await expect(roster(page)).toBeVisible();

  // clicking a character (or its name tag) in the scene opens its terminal too
  const canvas = page.locator('[data-testid="office-view"] canvas');
  const hit = await canvas.evaluate((c: HTMLCanvasElement) => {
    const r = c.getBoundingClientRect();
    for (let y = 4; y < r.height; y += 5) for (let x = 4; x < r.width; x += 5) {
      c.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left + x, clientY: r.top + y }));
      if (c.style.cursor === 'pointer') return { x, y };
    }
    return null;
  });
  expect(hit).not.toBeNull();
  await canvas.click({ position: hit! });
  await expect(panel).toBeVisible();

  // "프로젝트에서 열기" → that project's terminal tab
  await page.getByTestId('office-terminal-close').click();
  await roster(page).getByRole('button').first().click();
  await page.getByTestId('office-terminal-goto').click();
  await expect(page.getByRole('heading', { name: '오피스A' })).toBeVisible();
  await expect(page.getByTestId('terminal-tab-2')).toHaveAttribute('aria-selected', 'true');

  // closing a terminal frees its seat
  await request.delete(`${API}/api/terminals/${t1}`);
  await page.getByTestId('nav-office').click();
  await expect(roster(page).getByRole('button')).toHaveCount(1);
});

test('office: more than ten terminals add characters', async ({ page, request }) => {
  const a = await createProject(request, '오피스많이');
  for (let i = 0; i < 11; i++) await openTerminal(request, a.id);
  await page.goto('/');
  await page.getByTestId('nav-office').click();
  await expect(roster(page).getByRole('button')).toHaveCount(11);
  // seat 11 gets an extra character cloned from a built-in one ("민준 2")
  await expect(page.getByTestId('office-seat-11')).toContainText(/ 2 · /);
});

test('office settings: theme, preview, project filter persist', async ({ page, request }) => {
  const a = await createProject(request, '보일것');
  const b = await createProject(request, '숨길것');
  await openTerminal(request, a.id);
  await openTerminal(request, b.id);

  await page.goto('/');
  await page.getByTestId('nav-office').click();
  await page.getByTestId('office-open-settings').click();
  await expect(page.getByRole('tab', { name: '오피스' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('office-preview').locator('canvas')).toBeVisible();

  await page.getByTestId('office-theme-dog').click();
  await expect(page.getByTestId('office-theme-dog')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('office-time-night').click();
  await page.getByTestId('office-label-project').click();
  await page.getByTestId('office-projects-pick').click();
  await page.getByTestId('office-project-숨길것').uncheck();

  await page.reload();
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('tab', { name: '오피스' }).click();
  await expect(page.getByTestId('office-theme-dog')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('office-time-night')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('office-project-숨길것')).not.toBeChecked();

  await page.getByTestId('nav-office').click();
  await expect(roster(page).getByRole('button')).toHaveCount(1);
  // the seat it got before the filter stays (seat order follows project ids, so not always seat 1)
  const seat = roster(page).getByRole('button');
  await expect(seat).toContainText('보일것');
  // dog theme: the seat is a dog
  await expect(seat).toContainText(/콩이|잿빛|보리|점박|구름|해피|크림|깜이|백구|초코/);
});

test('office motion: keeps moving under reduced motion unless asked to follow the system', async ({ page, request }) => {
  const a = await createProject(request, '움직임');
  await openTerminal(request, a.id);
  // Windows with "animation effects" off reports prefers-reduced-motion: reduce
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByTestId('nav-office').click();
  const canvas = page.locator('[data-testid="office-view"] canvas');
  await expect(canvas).toBeVisible();
  const frame = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());

  // default "항상 움직임": still drawing new frames well after 3 seconds
  await page.waitForTimeout(3500);
  const a1 = await frame();
  await page.waitForTimeout(800);
  expect(await frame()).not.toBe(a1);

  // "시스템 설정 따름": draws briefly, then holds still
  await page.getByTestId('office-open-settings').click();
  await page.getByTestId('office-motion-system').click();
  await expect(page.getByTestId('office-motion-system')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('nav-office').click();
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(2500);
  const b1 = await frame();
  await page.waitForTimeout(800);
  expect(await frame()).toBe(b1);

  // back to "항상 움직임" resumes
  await page.getByTestId('office-open-settings').click();
  await page.getByTestId('office-motion-on').click();
  await page.getByTestId('nav-office').click();
  await page.waitForTimeout(500);
  const c1 = await frame();
  await page.waitForTimeout(800);
  expect(await frame()).not.toBe(c1);
});

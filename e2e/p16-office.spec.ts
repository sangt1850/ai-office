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
  // clicking an empty spot of the scene (outside the drawer) closes it too
  await roster(page).getByRole('button').first().click();
  await expect(panel).toBeVisible();
  // record the drawer's slide state while it closes: it must not slide back in (no close→open→close flicker)
  await expect(panel).toHaveClass(/translate-x-0/);
  await panel.evaluate((el) => {
    const log: boolean[] = [];
    (window as unknown as { __slide: boolean[] }).__slide = log;
    new MutationObserver(() => log.push(el.classList.contains('translate-x-0'))).observe(el, { attributes: true, attributeFilter: ['class'] });
  });
  await page.locator('[data-testid="office-view"] canvas').click({ position: { x: 6, y: 120 } });
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => (window as unknown as { __slide: boolean[] }).__slide)).not.toContain(true);

  // clicking a character (or its name tag) in the scene opens its terminal too
  const canvas = page.locator('[data-testid="office-view"] canvas');
  const hit = await canvas.evaluate((c: HTMLCanvasElement) => {
    const r = c.getBoundingClientRect();
    for (let y = 4; y < r.height; y += 5) for (let x = 4; x < r.width; x += 5) {
      c.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left + x, clientY: r.top + y }));
      if (c.style.cursor === 'pointer') {
        // click in the same task: characters walk, so a later click could miss
        c.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + x, clientY: r.top + y }));
        return { x, y };
      }
    }
    return null;
  });
  expect(hit).not.toBeNull();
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

test('office start: every character already sits at an object, none stands mid-room', async ({ page, request }) => {
  const a = await createProject(request, '시작배치');
  for (let i = 0; i < 3; i++) await openTerminal(request, a.id);
  await page.goto('/');
  await page.getByTestId('nav-office').click();
  await expect(page.locator('[data-testid="office-view"] canvas')).toBeVisible();
  await expect(roster(page).getByRole('button')).toHaveCount(3);
  // well before anyone could walk anywhere: each seat already shows an object action
  await page.waitForTimeout(700);
  for (const row of await roster(page).getByRole('button').all()) {
    const text = (await row.textContent()) ?? '';
    // "name · 쉬는 중" is the no-action fallback; "소파에서 쉬는 중" is a real object action
    expect(text).not.toMatch(/· (쉬는 중|어슬렁|→|이동)|자리로 가는 중/);
  }
});

test('office drawer: drag the left edge to resize, remembered, double-click resets', async ({ page, request }) => {
  const a = await createProject(request, '폭조절');
  await openTerminal(request, a.id);
  await page.setViewportSize({ width: 1500, height: 850 });
  await page.goto('/');
  await page.getByTestId('nav-office').click();
  await roster(page).getByRole('button').first().click();
  const panel = page.getByTestId('office-terminal');
  await expect(panel).toHaveClass(/translate-x-0/);
  await page.waitForTimeout(400);
  const width = async () => (await panel.boundingBox())!.width;
  const screenW = async () => (await panel.locator('.xterm-screen').boundingBox())!.width;
  const w0 = await width();
  const s0 = await screenW();

  const drag = async (dx: number) => {
    const h = (await page.getByTestId('office-terminal-resize').boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + dx / 2, h.y + h.height / 2, { steps: 4 });
    await page.mouse.move(h.x + h.width / 2 + dx, h.y + h.height / 2, { steps: 4 });
    await page.mouse.up();
  };

  // wider: drag left by 200px, and the terminal screen follows (refit)
  await drag(-200);
  expect(Math.abs((await width()) - (w0 + 200))).toBeLessThan(4);
  await expect.poll(screenW).toBeGreaterThan(s0 + 100);
  // dragging the drawer did not count as a click outside it
  await expect(panel).toHaveClass(/translate-x-0/);

  // narrower than the minimum: stops at 360px
  await drag(2000);
  expect(Math.round(await width())).toBe(360);

  // remembered after a reload
  await drag(-300);
  const kept = await width();
  await page.reload();
  await page.getByTestId('nav-office').click();
  await roster(page).getByRole('button').first().click();
  await expect(panel).toHaveClass(/translate-x-0/);
  expect(Math.abs((await width()) - kept)).toBeLessThan(2);

  // double-click the edge: back to the default width
  await page.getByTestId('office-terminal-resize').dblclick();
  expect(Math.abs((await width()) - w0)).toBeLessThan(2);
});

test('office start (cat theme): the cat wheel is always taken, by a working cat first', async ({ page }) => {
  await page.goto('/');
  const runs = await page.evaluate(async () => {
    const m = await import('/src/components/office/living-scene/scene-engine.js');
    const c = document.createElement('canvas');
    c.style.cssText = 'width:800px;height:600px';
    document.body.appendChild(c);
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const out: { wheel: string[]; worker: string }[] = [];
    for (let i = 0; i < 12; i++) {
      const s = m.createLivingScene(c, { theme: 'cat' });
      // like the office view: statuses are posted before the first frame; seat 3 is working
      s.postEvent({ agentId: 'term-1', status: 'queued', title: 'a' });
      if (i % 2 === 0) s.postEvent({ agentId: 'term-3', status: 'running', title: 'b' });
      await frame();
      const ag = s.agents();
      out.push({ wheel: ag.filter((a) => a.action === '캣휠 달리기').map((a) => a.agentId ?? ''), worker: i % 2 === 0 ? 'term-3' : '' });
      s.destroy();
    }
    c.remove();
    return out;
  });
  for (const r of runs) {
    expect(r.wheel).toHaveLength(1);
    if (r.worker) expect(r.wheel[0]).toBe(r.worker);
    else expect(r.wheel[0]).not.toBe('term-1'); // a queued terminal's cat is never put on the wheel
  }
});

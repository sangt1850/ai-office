import { expect, type APIRequestContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

export const API = `http://127.0.0.1:${process.env['E2E_API_PORT'] ?? '4100'}`;
export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA = path.join(ROOT, 'e2e', '.data');
export const CLAUDE_CFG = path.join(DATA, 'claude-config');

let counter = 0;
/** Fresh project folder under e2e/.data/projects. */
export function makeProjectDir(name: string): string {
  counter += 1;
  const dir = path.join(DATA, 'projects', `${name}-${Date.now()}-${counter}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir.replace(/\\/g, '/');
}

export interface ProjectInfo { id: string; name: string; rootPath: string; statusHook: boolean; harnessMode: string }

export async function createProject(request: APIRequestContext, name: string, opts: { statusHook?: boolean; harnessMode?: 'personal' | 'team'; dir?: string } = {}): Promise<ProjectInfo> {
  const rootPath = opts.dir ?? makeProjectDir(name);
  const r = await request.post(`${API}/api/projects`, { data: { name, rootPath, statusHook: opts.statusHook ?? true, harnessMode: opts.harnessMode } });
  expect(r.status(), await r.text()).toBe(201);
  return r.json();
}

export async function deleteAllProjects(request: APIRequestContext): Promise<void> {
  const list = await (await request.get(`${API}/api/projects`)).json() as ProjectInfo[];
  for (const p of list) await request.delete(`${API}/api/projects/${p.id}`);
}

export async function terminals(request: APIRequestContext, projectId: string): Promise<Array<{ ptyId: string; index: number; label: string }>> {
  return (await request.get(`${API}/api/projects/${projectId}/terminals`)).json();
}

const FIX = path.join(ROOT, 'fixtures', 'hooks');
/** Simulate Claude Code firing a hook for a terminal. */
export async function sendHook(request: APIRequestContext, terminalId: string, projectId: string, fixture: string): Promise<void> {
  const payload = JSON.parse(fs.readFileSync(path.join(FIX, `${fixture}.json`), 'utf-8'));
  const r = await request.post(`${API}/api/hooks/${payload.hook_event_name}`, { data: { terminalId, projectId, payload } });
  expect(r.status()).toBe(200);
}

/** Record browser notifications instead of showing them. */
export async function spyNotifications(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const notes: Array<{ title: string; body?: string }> = [];
    (window as unknown as { __notes: typeof notes }).__notes = notes;
    class FakeNotification {
      static permission = 'granted';
      static requestPermission() { return Promise.resolve('granted'); }
      onclick: (() => void) | null = null;
      constructor(public title: string, opts?: { body?: string }) {
        notes.push({ title, body: opts?.body });
        (window as unknown as { __lastNote: FakeNotification }).__lastNote = this;
      }
      close() { /* noop */ }
    }
    (window as unknown as { Notification: unknown }).Notification = FakeNotification;
  });
}

export async function notes(page: Page): Promise<Array<{ title: string; body?: string }>> {
  return page.evaluate(() => (window as unknown as { __notes: Array<{ title: string; body?: string }> }).__notes ?? []);
}

export function xterm(page: Page) {
  return page.locator('.xterm-rows').locator('visible=true');
}

export async function typeInTerminal(page: Page, text: string): Promise<void> {
  await page.locator('.xterm-screen').locator('visible=true').first().click();
  await page.keyboard.type(text);
}

export function writeTranscript(rootPath: string, sessionId: string, prompt: string): void {
  const native = process.platform === 'win32' ? rootPath.replace(/\//g, '\\') : rootPath;
  const dir = path.join(CLAUDE_CFG, 'projects', native.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`),
    JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: prompt } }) + '\n');
}

const MENU_OF: Record<string, '운영' | '하네스'> = {
  '대시보드': '운영', '시스템': '운영', '오류 이슈': '운영', '개발 서버·포트': '운영', '헬스체크': '운영', 'Git 현황': '운영',
  '내 하네스': '하네스', '제안함': '하네스', '하네스 점검': '하네스', '스킬 공유': '하네스',
};

/** Open a screen under a sidebar menu: click the menu (운영 / 하네스), then its tab. */
export async function openScreen(page: Page, tab: keyof typeof MENU_OF & string): Promise<void> {
  const menu = MENU_OF[tab];
  if (!menu) throw new Error(`unknown screen: ${tab}`);
  // Accessible names may end with a badge count ("하네스 4", "제안함 4")
  const withBadge = (label: string) => new RegExp('^' + label + '( \\d+)?$');
  await page.getByRole('navigation', { name: '사이드바' }).getByRole('button', { name: withBadge(menu) }).click();
  const tabEl = page.getByRole('tablist', { name: `${menu} 메뉴` }).getByRole('tab', { name: withBadge(tab) });
  await tabEl.click();
  await expect(tabEl).toHaveAttribute('aria-selected', 'true');
}

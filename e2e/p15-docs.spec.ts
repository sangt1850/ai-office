import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { API, createProject, deleteAllProjects, makeProjectDir } from './helpers';

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

function makeDocs(): string {
  const root = makeProjectDir('문서탭');
  const w = (rel: string, data: string | Buffer) => {
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
  };
  w('README.md', '# 읽어보기\n\n프로젝트 소개 문단입니다.\n\n[가이드로 이동](docs/guide.md#설치)\n');
  w('docs/guide.md', '# 가이드\n\n## 개요\n\n본문 한글 텍스트.\n\n## 설치\n\n설치 방법.\n\n![그림](img/dot.png)\n\n| 열1 | 열2 |\n| --- | --- |\n| 가 | 나 |\n\n<script>window.__xss = 1</script>\n');
  w('docs/img/dot.png', Buffer.from(PNG_1x1, 'base64'));
  w('docs/notes.txt', '메모 텍스트 파일\n둘째 줄\n');
  w('be/docs/api.md', '# BE API\n');
  w('node_modules/pkg/docs/skip.md', '# 무시돼야 함\n');
  w('src/code.ts', 'export {};\n');
  return root;
}

test('docs tab: list, filter, viewer settings, links, images, keyboard', async ({ page, request }) => {
  const root = makeDocs();
  const p = await createProject(request, '문서프로젝트', { dir: root });

  // API: list and path safety
  const list = await (await request.get(`${API}/api/projects/${p.id}/docs`)).json() as { files: Array<{ path: string }> };
  expect(list.files.map((f) => f.path)).toEqual(['README.md', 'be/docs/api.md', 'docs/guide.md', 'docs/img/dot.png', 'docs/notes.txt']);
  expect((await request.get(`${API}/api/projects/${p.id}/docs/raw?path=${encodeURIComponent('../x.md')}`)).status()).toBe(400);
  expect((await request.get(`${API}/api/projects/${p.id}/docs/raw?path=src/code.ts`)).status()).toBe(415);

  await page.goto('/');
  await page.getByTestId('project-문서프로젝트').click();
  await page.getByRole('tab', { name: '문서' }).click();

  // grouped list, search and kind filter
  await expect(page.locator('[data-doc-path]')).toHaveCount(5);
  await expect(page.getByText('프로젝트 루트')).toBeVisible();
  await expect(page.getByText('be/docs/')).toBeVisible();
  await page.getByRole('button', { name: /^이미지/ }).click();
  await expect(page.locator('[data-doc-path]')).toHaveCount(1);
  await page.getByRole('button', { name: /^전체/ }).click();
  await page.getByLabel('문서 검색').fill('notes');
  await expect(page.locator('[data-doc-path]')).toHaveCount(1);
  await page.getByLabel('문서 검색').fill('');

  // open README full screen
  await page.locator('[data-doc-path="README.md"]').click();
  const viewer = page.getByRole('dialog', { name: /문서 보기/ });
  await expect(viewer).toBeVisible();
  await expect(page.getByTestId('doc-title')).toHaveText('README.md');
  await expect(page.getByTestId('doc-markdown')).toContainText('프로젝트 소개 문단입니다');

  // font size buttons and keyboard
  await expect(page.getByTestId('doc-font-size')).toHaveText('16px');
  await viewer.getByRole('button', { name: '글자 크게' }).click();
  await expect(page.getByTestId('doc-font-size')).toHaveText('17px');
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await expect(page.getByTestId('doc-font-size')).toHaveText('15px');
  await expect(page.getByTestId('doc-markdown')).toHaveCSS('font-size', '15px');

  // reading theme changes the background
  await viewer.getByRole('button', { name: '세피아 테마' }).click();
  await expect(viewer).toHaveCSS('background-color', 'rgb(244, 236, 216)');

  // a relative link with an anchor opens the other document
  await page.getByTestId('doc-markdown').getByRole('link', { name: '가이드로 이동' }).click();
  await expect(page.getByTestId('doc-title')).toHaveText('guide.md');
  await expect(page.getByTestId('doc-markdown').locator('table')).toBeVisible();
  // sanitized: the script never ran and is not in the DOM
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  await expect(page.getByTestId('doc-markdown').locator('script')).toHaveCount(0);
  // table of contents
  await expect(viewer.getByRole('navigation', { name: '목차' })).toContainText('설치');

  // image inside markdown opens large; Esc closes only the image
  await page.getByTestId('doc-markdown').locator('img').click();
  await expect(viewer.getByText('이미지 크게 보기')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer.getByText('이미지 크게 보기')).toBeHidden();
  await expect(viewer).toBeVisible();

  // → goes to the next document (image), zoom works
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('doc-title')).toHaveText('dot.png');
  await expect(page.getByTestId('doc-image')).toBeVisible();
  const z0 = await page.getByTestId('image-zoom').innerText();
  await viewer.getByRole('button', { name: '확대' }).click();
  await expect(page.getByTestId('image-zoom')).not.toHaveText(z0);

  // → text file
  await viewer.getByRole('button', { name: '다음 문서' }).click();
  await expect(page.getByTestId('doc-text')).toContainText('둘째 줄');

  // settings persist across reopen
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await page.locator('[data-doc-path="docs/guide.md"]').click();
  await expect(page.getByTestId('doc-font-size')).toHaveText('15px');
  await expect(viewer).toHaveCSS('background-color', 'rgb(244, 236, 216)');
  await page.keyboard.press('Escape');
});

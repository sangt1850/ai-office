import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_CFG, DATA, createProject } from './helpers';

const STORE = path.join(DATA, 'skill-store');

const put = (base: string, rel: string, text: string) => {
  const abs = path.join(base, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
};

async function openTransfer(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '설정' }).first().click();
  await page.getByRole('tab', { name: '스킬 옮기기' }).click();
  await expect(page.getByTestId('skill-transfer')).toBeVisible();
}

test('pick skills to export as a file, then pick which ones to import elsewhere with a diff', async ({ page, request }) => {
  test.setTimeout(90_000);
  put(CLAUDE_CFG, 'skills/p17-report/SKILL.md', '---\nname: p17-report\ndescription: 주간 보고\n---\n\nreferences/form.md 참고\n');
  put(CLAUDE_CFG, 'skills/p17-report/references/form.md', '# 양식\n');
  put(CLAUDE_CFG, 'skills/p17-other/SKILL.md', '---\nname: p17-other\ndescription: 안 옮김\n---\n');
  put(CLAUDE_CFG, 'commands/p17-ship.md', '배포해줘 $ARGUMENTS\n');
  const proj = await createProject(request, 'p17', { statusHook: false });

  await openTransfer(page);
  await page.getByTestId('sub-file').click();

  // --- export: pick two of the three, download the file
  const exp = page.getByTestId('skill-export');
  await expect(exp.getByTestId('export-item').filter({ hasText: 'p17-other' })).toBeVisible();
  await expect(exp.getByTestId('export-run')).toBeDisabled();
  await exp.getByLabel('p17-report 선택').check();
  await exp.getByLabel('p17-ship 선택').check();
  await expect(exp.getByTestId('export-run')).toHaveText('선택한 2개 파일로 내보내기');
  const [download] = await Promise.all([page.waitForEvent('download'), exp.getByTestId('export-run').click()]);
  expect(download.suggestedFilename()).toMatch(/^ai-office-skills-\d{8}-\d{4}\.json$/);
  const file = path.join(DATA, 'p17-bundle.json');
  await download.saveAs(file);
  await expect(exp.getByTestId('export-done')).toContainText('2개 항목(파일 3개)');
  const bundle = JSON.parse(fs.readFileSync(file, 'utf-8')) as { items: Array<{ name: string; files: Array<{ path: string }> }> };
  expect(bundle.items.map((i) => i.name)).toEqual(['p17-report', 'p17-ship']);
  expect(bundle.items[0]!.files.map((f) => f.path)).toEqual(['SKILL.md', 'references/form.md']);

  // --- import into the project ("the other PC"): both new and picked by default
  const imp = page.getByTestId('skill-import');
  await imp.getByTestId('import-place').selectOption(`proj:${proj.id}`);
  await imp.getByTestId('import-file').setInputFiles(file);
  const items = imp.getByTestId('import-item');
  await expect(items).toHaveCount(2);
  await expect(items.getByTestId('import-status')).toHaveText(['새로 추가', '새로 추가']);
  await expect(items.filter({ hasText: 'p17-report' })).toContainText('파일 2개');
  // Leave the command out this time
  await imp.getByLabel('p17-ship 선택').uncheck();
  await imp.getByTestId('import-run').click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('스킬 가져오기 · 1개 항목');
  await expect(dialog).toContainText('project:.claude/skills/p17-report/SKILL.md');
  await expect(dialog).toContainText('project:.claude/skills/p17-report/references/form.md');
  await expect(dialog).not.toContainText('p17-ship');
  await dialog.getByRole('button', { name: '가져오기' }).click();
  await expect(dialog).toBeHidden();
  await expect(imp.getByTestId('import-done')).toContainText('1개 항목을 가져왔습니다(파일 2개)');
  expect(fs.readFileSync(path.join(proj.rootPath, '.claude', 'skills', 'p17-report', 'references', 'form.md'), 'utf-8')).toBe('# 양식\n');
  expect(fs.existsSync(path.join(proj.rootPath, '.claude', 'commands', 'p17-ship.md'))).toBe(false);
  await expect(items.filter({ hasText: 'p17-report' }).getByTestId('import-status')).toHaveText('이미 같음');
  await expect(imp.getByLabel('p17-report 선택')).toBeDisabled();
  await expect(imp.getByTestId('import-run')).toHaveText('선택한 1개 가져오기');

  // --- a locally edited skill shows as changed, is not picked by default, and only the changed file is in the diff
  put(proj.rootPath, '.claude/skills/p17-report/SKILL.md', '---\nname: p17-report\ndescription: 내가 고침\n---\n');
  await imp.getByTestId('import-file').setInputFiles(file);
  const report = items.filter({ hasText: 'p17-report' });
  await expect(report.getByTestId('import-status')).toHaveText('내용 다름');
  await expect(report).toContainText('(SKILL.md)');
  await expect(imp.getByLabel('p17-report 선택')).not.toBeChecked();
  await imp.getByLabel('p17-ship 선택').uncheck();
  await imp.getByLabel('p17-report 선택').check();
  await imp.getByTestId('import-run').click();
  await expect(dialog).toContainText('내가 고침');
  await expect(dialog).not.toContainText('project:.claude/skills/p17-report/references/form.md');
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(dialog).toBeHidden();
  expect(fs.readFileSync(path.join(proj.rootPath, '.claude', 'skills', 'p17-report', 'SKILL.md'), 'utf-8')).toContain('내가 고침');

  // --- the import shows in the project's change history as 가져오기
  const hist = await (await request.get(`http://127.0.0.1:${process.env['E2E_API_PORT'] ?? '4100'}/api/harness/changes?projectId=${proj.id}`)).json() as Array<{ source: string; key: string }>;
  expect(hist.filter((c) => c.source === 'import').map((c) => c.key).sort()).toEqual([
    'project:.claude/skills/p17-report/SKILL.md', 'project:.claude/skills/p17-report/references/form.md',
  ]);

  // --- a file that is not a bundle
  const junk = path.join(DATA, 'p17-junk.json');
  fs.writeFileSync(junk, '{"hello":1}');
  await imp.getByTestId('import-file').setInputFiles(junk);
  await expect(imp.getByRole('alert')).toContainText('AI Office 스킬 파일이 아닙니다');
  await expect(imp.getByTestId('import-item')).toHaveCount(0);
});

test('upload skills to the store (files in skill-store/), receive them elsewhere, and delete them', async ({ page, request }) => {
  put(CLAUDE_CFG, 'skills/p17s-deploy/SKILL.md', '---\nname: p17s-deploy\ndescription: 배포\n---\n\nreferences/steps.md 참고\n');
  put(CLAUDE_CFG, 'skills/p17s-deploy/references/steps.md', '1. 빌드\n');
  put(CLAUDE_CFG, 'skills/p17s-skip/SKILL.md', '---\nname: p17s-skip\ndescription: 안 올림\n---\n');
  put(CLAUDE_CFG, 'commands/p17s-ship.md', '배포 $ARGUMENTS\n');
  const proj = await createProject(request, 'p17s', { statusHook: false });

  await openTransfer(page);
  await expect(page.getByTestId('sub-store')).toHaveAttribute('aria-pressed', 'true');
  const store = page.getByTestId('skill-store');
  await expect(store.getByTestId('store-dir')).toContainText('skill-store');
  await expect(store.getByTestId('store-empty')).toBeVisible();

  // --- upload two of three; the diff shows the repo paths and nothing is written until 올리기
  const up = page.getByTestId('store-upload');
  await expect(up.getByTestId('upload-run')).toBeDisabled();
  await up.getByLabel('p17s-deploy 선택').check();
  await up.getByLabel('p17s-ship 선택').check();
  await up.getByTestId('upload-run').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('보관함에 올리기 · 2개 항목');
  await expect(dialog).toContainText('skill-store/skills/p17s-deploy/references/steps.md');
  await expect(dialog).toContainText('skill-store/commands/p17s-ship.md');
  await expect(dialog).not.toContainText('p17s-skip');
  expect(fs.existsSync(path.join(STORE, 'skills'))).toBe(false);
  await dialog.getByRole('button', { name: '올리기' }).click();
  await expect(dialog).toBeHidden();
  await expect(up.getByTestId('upload-done')).toContainText('2개 항목을 보관함에 올렸습니다(파일 3개)');
  expect(fs.readFileSync(path.join(STORE, 'skills', 'p17s-deploy', 'references', 'steps.md'), 'utf-8')).toBe('1. 빌드\n');
  expect(fs.readFileSync(path.join(STORE, 'commands', 'p17s-ship.md'), 'utf-8')).toBe('배포 $ARGUMENTS\n');
  expect(fs.existsSync(path.join(STORE, 'skills', 'p17s-skip'))).toBe(false);
  await expect(store.getByTestId('store-item')).toHaveCount(2);
  await expect(store.getByTestId('store-item').filter({ hasText: 'p17s-deploy' })).toContainText('파일 2개');

  // --- uploading the same selection again says it is already the same
  await up.getByLabel('p17s-deploy 선택').check();
  await up.getByTestId('upload-run').click();
  await expect(up.getByTestId('upload-done')).toContainText('이미 보관함과 같습니다');
  await expect(dialog).toBeHidden();

  // --- a changed source is overwritten only after its diff is approved
  put(CLAUDE_CFG, 'skills/p17s-deploy/references/steps.md', '1. 빌드\n2. 배포\n');
  await up.getByLabel('p17s-deploy 선택').check();
  await up.getByTestId('upload-run').click();
  await expect(dialog).toContainText('2. 배포');
  await dialog.getByRole('button', { name: '취소' }).click();
  expect(fs.readFileSync(path.join(STORE, 'skills', 'p17s-deploy', 'references', 'steps.md'), 'utf-8')).toBe('1. 빌드\n');
  await up.getByTestId('upload-run').click();
  await dialog.getByRole('button', { name: '올리기' }).click();
  await expect(dialog).toBeHidden();
  expect(fs.readFileSync(path.join(STORE, 'skills', 'p17s-deploy', 'references', 'steps.md'), 'utf-8')).toBe('1. 빌드\n2. 배포\n');

  // --- receive into the project ("another PC"): both are new, pick only the skill
  const rec = page.getByTestId('store-receive');
  await rec.getByTestId('import-place').selectOption(`proj:${proj.id}`);
  const items = rec.getByTestId('import-item');
  await expect(items).toHaveCount(2);
  await expect(items.getByTestId('import-status')).toHaveText(['새로 추가', '새로 추가']);
  await rec.getByLabel('p17s-ship 선택').uncheck();
  await rec.getByTestId('import-run').click();
  await expect(dialog).toContainText('보관함에서 받기 · 1개 항목');
  await expect(dialog).toContainText('project:.claude/skills/p17s-deploy/references/steps.md');
  await dialog.getByRole('button', { name: '가져오기' }).click();
  await expect(dialog).toBeHidden();
  await expect(rec.getByTestId('import-done')).toContainText('1개 항목을 가져왔습니다(파일 2개)');
  expect(fs.readFileSync(path.join(proj.rootPath, '.claude', 'skills', 'p17s-deploy', 'references', 'steps.md'), 'utf-8')).toBe('1. 빌드\n2. 배포\n');
  expect(fs.existsSync(path.join(proj.rootPath, '.claude', 'commands', 'p17s-ship.md'))).toBe(false);
  await expect(items.filter({ hasText: 'p17s-deploy' }).getByTestId('import-status')).toHaveText('이미 같음');

  // --- delete: cancel keeps the files, 삭제 removes them (and the empty folders), the receive list follows
  await store.getByLabel('p17s-ship 삭제').click();
  await expect(dialog).toContainText('보관함에서 삭제 · p17s-ship');
  await expect(dialog).toContainText('skill-store/commands/p17s-ship.md');
  await dialog.getByRole('button', { name: '취소' }).click();
  expect(fs.existsSync(path.join(STORE, 'commands', 'p17s-ship.md'))).toBe(true);
  await store.getByLabel('p17s-deploy 삭제').click();
  await expect(dialog).toContainText('skill-store/skills/p17s-deploy/SKILL.md');
  await expect(dialog).toContainText('skill-store/skills/p17s-deploy/references/steps.md');
  await dialog.getByRole('button', { name: '삭제' }).click();
  await expect(dialog).toBeHidden();
  await expect(store.getByTestId('store-done')).toContainText('p17s-deploy을(를) 보관함에서 지웠습니다');
  expect(fs.existsSync(path.join(STORE, 'skills', 'p17s-deploy'))).toBe(false);
  await expect(store.getByTestId('store-item')).toHaveCount(1);
  await expect(items).toHaveCount(1);
  // what was already received stays
  expect(fs.existsSync(path.join(proj.rootPath, '.claude', 'skills', 'p17s-deploy', 'SKILL.md'))).toBe(true);

  await store.getByLabel('p17s-ship 삭제').click();
  await dialog.getByRole('button', { name: '삭제' }).click();
  await expect(dialog).toBeHidden();
  await expect(store.getByTestId('store-empty')).toBeVisible();
  await expect(rec.getByTestId('import-empty')).toContainText('보관함이 비어 있습니다');
  expect(fs.existsSync(path.join(STORE, 'commands', 'p17s-ship.md'))).toBe(false);
  // The source skills on this "PC" are untouched by all of the above
  expect(fs.existsSync(path.join(CLAUDE_CFG, 'skills', 'p17s-deploy', 'SKILL.md'))).toBe(true);
});

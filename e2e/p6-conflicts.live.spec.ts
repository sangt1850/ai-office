import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { API, createProject, deleteAllProjects } from './helpers';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

test('real claude finds contradicting rules', async ({ request }) => {
  const p = await createProject(request, '실제충돌', { statusHook: false });
  fs.writeFileSync(path.join(p.rootPath, 'CLAUDE.md'), '# x\n## 규칙\n- 커밋하기 전에 항상 전체 테스트를 실행한다\n- 테스트는 사용자가 요청할 때만 실행하고 그 외에는 절대 실행하지 않는다\n- DTO는 dto 폴더에 둔다\n');
  const r = await request.post(`${API}/api/health/conflicts`, { data: { projectId: p.id }, timeout: 180_000 });
  expect(r.status(), await r.text()).toBe(200);
  const found = await r.json() as Array<{ message: string; note: string }>;
  expect(found.length).toBeGreaterThanOrEqual(1);
  expect(found[0]!.message).toContain('테스트');
  console.log('conflict:', found[0]!.message, '|', found[0]!.note);
});

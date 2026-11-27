import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { API, ROOT, createProject, deleteAllProjects } from './helpers';

test.beforeAll(async ({ request }) => { await deleteAllProjects(request); });

test('real claude classifies a proposal and writes a rule line', async ({ request }) => {
  const p = await createProject(request, '실제분류', { statusHook: false });
  fs.writeFileSync(path.join(p.rootPath, 'pnpm-lock.yaml'), '');
  fs.writeFileSync(path.join(p.rootPath, 'CLAUDE.md'), '# shop\n\n## 규칙\n- DTO는 dto에\n');
  const native = p.rootPath.replace(/\//g, '\\');
  const dir = path.join(os.homedir(), '.claude', 'projects', (process.platform === 'win32' ? native : p.rootPath).replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  try {
    // the recorded sample ends right after the correction; append Claude acting on it (a Read) so it counts
    const actOn = JSON.stringify({ sessionId: '11111111-2222-4333-8444-555555555555', type: 'assistant', timestamp: '2026-11-26T01:00:40.000Z', message: { id: 'msg_x', role: 'assistant', content: [{ type: 'tool_use', id: 'tu_fix', name: 'Read', input: { file_path: 'C:\\work\\shop\\package.json' } }] } });
    const text = (fs.readFileSync(path.join(ROOT, 'fixtures', 'transcripts', 'sample.jsonl'), 'utf-8').replace(/\n?$/, '\n') + actOn + '\n')
      .replace(/2026-11-26T01:00:/g, `${new Date().toISOString().slice(0, 13)}:00:`);
    fs.writeFileSync(path.join(dir, '11111111-2222-4333-8444-555555555555.jsonl'), text);
    fs.writeFileSync(path.join(dir, '22222222-2222-4333-8444-555555555555.jsonl'), text);
    expect((await (await request.post(`${API}/api/ratchet/scan`, { data: { projectId: p.id } })).json()).created).toBe(4);
    const list = await (await request.get(`${API}/api/ratchet?projectId=${p.id}`)).json() as Array<{ id: number; signal: string }>;
    const c = list.find((x) => x.signal === 'correction')!;
    const r = await request.post(`${API}/api/ratchet/${c.id}/classify`, { data: {}, timeout: 180_000 });
    expect(r.status(), await r.text()).toBe(200);
    const j = await r.json();
    expect(['unknown', 'violated', 'unaware', 'invisible']).toContain(j.candidate.category);
    expect(j.candidate.rule.length).toBeGreaterThan(3);
    expect(j.draft.after).toContain(`- ${j.candidate.rule}`);
    expect(j.draft.after).toContain('- DTO는 dto에');
    console.log('classified:', j.candidate.category, '|', j.candidate.title, '|', j.candidate.rule);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

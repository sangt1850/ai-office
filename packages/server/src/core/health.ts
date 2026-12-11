/**
 * Harness health check across all projects. Findings never change files: they
 * become proposals (ratchet candidates) or are ignored.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { listProjects, getProject } from './project-service.js';
import { projectConfigDir } from './session-service.js';
import { listProjectFiles, listGlobalFiles, readText, type HarnessFile } from './harness/files.js';
import { validateMemory } from './harness/validate.js';
import { libraryStatus } from './hook-library.js';
import { harnessUsage } from './runs-service.js';
import { callModel } from './harness/assist.js';
import { proposeFromHealth, type Candidate } from './ratchet.js';

export type FindingType = 'bloat' | 'unused-agent' | 'unused-skill' | 'quiet-hook' | 'promote' | 'conflict';

export interface Finding {
  fingerprint: string;
  type: FindingType;
  projectId: string | null;
  projectName: string;
  targetKey: string;
  message: string;
  note: string | null;
  /** can be turned into a proposal */
  proposable: boolean;
  /** promote: projects and the shared line */
  promote?: { line: string; projects: Array<{ id: string; name: string; key: string }>; configDir: string };
}

const UNUSED_DAYS = 90;
const MIN_AGE_DAYS = 14;

function ignored(): Set<string> {
  return new Set(getDb().prepare(`SELECT fingerprint FROM health_ignore`).all().map((r) => r['fingerprint'] as string));
}

export function ignore(fingerprint: string): void {
  getDb().prepare(`INSERT OR IGNORE INTO health_ignore (fingerprint) VALUES (?)`).run(fingerprint);
}

function oldEnough(f: HarnessFile): boolean {
  return !!f.mtime && Date.now() - new Date(f.mtime).getTime() > MIN_AGE_DAYS * 86400_000;
}

/** "- 패키지 매니저는 pnpm만 사용한다" → normalized key; null for non-rule lines. */
export function ruleKey(line: string): string | null {
  const m = /^\s*[-*]\s+(.+?)\s*$/.exec(line);
  if (!m) return null;
  const t = m[1]!.replace(/\s+/g, ' ').trim();
  if (t.length < 6 || /^\(.*\)$/.test(t)) return null;
  return t.toLowerCase();
}

export async function healthReport(): Promise<Finding[]> {
  const skip = ignored();
  const out: Finding[] = [];
  const projects = listProjects();
  const rulesByConfig = new Map<string, Map<string, { line: string; projects: Map<string, { id: string; name: string; key: string }> }>>();
  /** global skills/commands are judged once per account folder, on the usage of all its projects */
  const globalUsage = new Map<string, { sessions: number; used: Set<string>; projects: string[]; projectId: string }>();

  for (const p of projects) {
    if (!fs.existsSync(p.rootPath)) continue;
    const files = listProjectFiles(p.rootPath);
    const configDir = projectConfigDir(p.id);
    let usage: Awaited<ReturnType<typeof harnessUsage>> | null = null;
    try { usage = await harnessUsage(p.id, UNUSED_DAYS); } catch { usage = null; }

    for (const f of files.filter((x) => x.kind === 'memory' && x.exists)) {
      const text = readText(f.abs) ?? '';
      const big = validateMemory(text, null).filter((i) => /줄입니다|토큰/.test(i.message));
      if (big.length) out.push({ fingerprint: `bloat:${p.id}:${f.key}`, type: 'bloat', projectId: p.id, projectName: p.name, targetKey: f.key, message: `${f.rel} ${big.map((i) => i.message.split('.')[0]).join(' · ')}`, note: '매 세션 통째로 읽히므로 짧을수록 좋습니다', proposable: true });
      // collect rule lines for promotion
      for (const line of text.split(/\r?\n/)) {
        const k = ruleKey(line);
        if (!k) continue;
        const byKey = rulesByConfig.get(configDir) ?? new Map();
        rulesByConfig.set(configDir, byKey);
        const e = byKey.get(k) ?? { line: line.trim().replace(/^[-*]\s+/, ''), projects: new Map() };
        e.projects.set(p.id, { id: p.id, name: p.name, key: f.key });
        byKey.set(k, e);
      }
    }
    if (usage && usage.sessions > 0) {
      for (const f of files.filter((x) => (x.kind === 'skill' || x.kind === 'command') && x.name && oldEnough(x))) {
        const what = f.kind === 'skill' ? '스킬' : '명령';
        if (!usage.skills[f.name!]) out.push({ fingerprint: `unused-skill:${p.id}:${f.key}`, type: 'unused-skill', projectId: p.id, projectName: p.name, targetKey: f.key, message: `${what} /${f.name} · ${UNUSED_DAYS}일 동안 사용 0회`, note: null, proposable: true });
      }
    }
    try {
      for (const h of libraryStatus(p.id, p.rootPath).filter((x) => x.installed && x.firedCount === 0)) {
        const guard = h.id.startsWith('guard-');
        out.push({ fingerprint: `quiet-hook:${p.id}:${h.id}`, type: 'quiet-hook', projectId: p.id, projectName: p.name, targetKey: 'project:.claude/settings.local.json', message: `훅 ${h.name} · 발동 기록 없음`, note: guard ? '차단 훅은 사고가 없었다는 뜻일 수 있어 삭제를 권하지 않습니다' : '명령이나 대상 확장자가 맞는지 확인해 보세요', proposable: false });
      }
    } catch { /* invalid settings */ }

    if (usage && usage.sessions > 0) {
      const g = globalUsage.get(configDir) ?? { sessions: 0, used: new Set<string>(), projects: [], projectId: p.id };
      g.sessions += usage.sessions;
      for (const name of Object.keys(usage.skills)) g.used.add(name);
      g.projects.push(p.name);
      globalUsage.set(configDir, g);
    }
  }

  for (const [configDir, g] of globalUsage) {
    for (const f of listGlobalFiles(configDir).filter((x) => (x.kind === 'skill' || x.kind === 'command') && x.name && oldEnough(x))) {
      if (g.used.has(f.name!)) continue;
      const what = f.kind === 'skill' ? '전역 스킬' : '전역 명령';
      out.push({ fingerprint: `unused-skill:global:${configDir}:${f.key}`, type: 'unused-skill', projectId: g.projectId, projectName: '전역', targetKey: f.key, message: `${what} /${f.name} · 등록한 프로젝트 전체(${g.projects.join(', ')})에서 ${UNUSED_DAYS}일 동안 사용 0회`, note: '앱에 등록하지 않은 폴더에서 쓰일 수 있습니다', proposable: true });
    }
  }

  for (const [configDir, byKey] of rulesByConfig) {
    const globalText = (readText(path.join(configDir, 'CLAUDE.md')) ?? '').toLowerCase();
    for (const [k, e] of byKey) {
      if (e.projects.size < 2 || globalText.includes(k)) continue;
      const list = [...e.projects.values()];
      out.push({
        fingerprint: `promote:${configDir}:${k}`,
        type: 'promote',
        projectId: null,
        projectName: '전역',
        targetKey: 'global:CLAUDE.md',
        message: `"${e.line}" 규칙이 ${list.map((x) => x.name).join(', ')}에 똑같이 있습니다`,
        note: '전역 CLAUDE.md로 올리고 프로젝트에서는 지울 수 있습니다. 다른 계정의 프로젝트에는 영향이 없습니다',
        proposable: false,
        promote: { line: e.line, projects: list, configDir },
      });
    }
  }
  return out.filter((f) => !skip.has(f.fingerprint));
}

/** Turn a finding into a proposal. */
export function proposeFinding(f: Finding): Candidate {
  if (!f.projectId || !f.proposable) throw Object.assign(new Error('이 항목은 제안으로 만들 수 없습니다'), { status: 400 });
  const evidence = [{ sessionId: null, at: new Date().toISOString(), text: `하네스 점검: ${f.message}` }];
  if (f.type === 'bloat') {
    return proposeFromHealth({ projectId: f.projectId, fingerprint: `health:${f.fingerprint}`, category: 'unknown', title: `${f.targetKey.replace(/^[a-z]+:/, '')} 줄이기`, prescription: '대화 패널에서 Claude에게 줄여 달라고 한 뒤 적용', action: 'edit', targetKey: f.targetKey, evidence });
  }
  if (f.type === 'conflict') {
    return proposeFromHealth({ projectId: f.projectId, fingerprint: `health:${f.fingerprint}`, category: 'unknown', title: '서로 충돌하는 규칙 정리', prescription: '대화 패널에서 어느 쪽을 남길지 정해 고친 뒤 적용', action: 'edit', targetKey: f.targetKey, evidence });
  }
  return proposeFromHealth({ projectId: f.projectId, fingerprint: `health:${f.fingerprint}`, category: 'unknown', title: `${f.message.split(' · ')[0]} 삭제`, prescription: '파일 삭제 (백업은 보관됨)', action: 'delete', targetKey: f.targetKey, evidence });
}

const ConflictSchema = z.object({ conflicts: z.array(z.object({ a: z.string(), b: z.string(), why: z.string() })).max(20) });

/** Ask the model for contradicting rules in a project's CLAUDE.md + agents. */
export async function findConflicts(projectId: string, model?: string): Promise<Finding[]> {
  const p = getProject(projectId);
  if (!p) throw Object.assign(new Error('Project not found'), { status: 404 });
  const files = listProjectFiles(p.rootPath).filter((f) => f.exists && f.kind === 'memory');
  const global = listGlobalFiles(projectConfigDir(projectId)).filter((f) => f.exists && f.kind === 'memory');
  const docs = [...global, ...files].map((f) => `=== ${f.key} ===\n${(readText(f.abs) ?? '').slice(0, 12000)}`).join('\n\n');
  if (!docs.trim()) return [];
  const prompt = [
    'Find rules that directly contradict each other in these Claude Code instruction files (same topic, incompatible instructions).',
    'Ignore rules that merely differ in scope. Quote each rule exactly. Explain in Korean in one short sentence.',
    'Return ONLY JSON: {"conflicts": [{"a": "<rule text>", "b": "<rule text>", "why": "..."}]} (empty list if none).',
    '',
    docs,
  ].join('\n');
  const raw = await callModel(prompt, { model, projectId });
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  let parsed: z.infer<typeof ConflictSchema> | null = null;
  if (s >= 0 && e > s) { try { const r = ConflictSchema.safeParse(JSON.parse(raw.slice(s, e + 1))); if (r.success) parsed = r.data; } catch { /* invalid */ } }
  if (!parsed) throw Object.assign(new Error('Claude 응답을 읽지 못했습니다. 다시 시도해 주세요.'), { status: 502 });
  const skip = ignored();
  const target = files.find((f) => f.key === 'project:CLAUDE.md') ?? files.find((f) => f.kind === 'memory') ?? files[0];
  return parsed.conflicts.map((c, i) => ({
    fingerprint: `conflict:${p.id}:${(c.a + '|' + c.b).toLowerCase().slice(0, 200)}`,
    type: 'conflict' as const,
    projectId: p.id,
    projectName: p.name,
    targetKey: target?.key ?? 'project:CLAUDE.md',
    message: `"${c.a}" ↔ "${c.b}"`,
    note: c.why,
    proposable: true,
    _i: i,
  })).filter((f) => !skip.has(f.fingerprint)).map(({ _i, ...f }) => { void _i; return f; });
}

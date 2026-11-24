import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { runOneshot } from '../claude/index.js';

const ProfileFrontmatterSchema = z.object({
  name: z.string(),
  stack: z.string().optional(),
  language: z.string().optional(),
  framework: z.string().optional(),
  purpose: z.string().optional(),
});

export type ProfileFrontmatter = z.infer<typeof ProfileFrontmatterSchema>;

export interface GeneratedProfile {
  frontmatter: ProfileFrontmatter;
  markdown: string;
}

const KEY_FILES = [
  'package.json', 'tsconfig.json', 'README.md', 'readme.md',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'Cargo.toml', 'go.mod',
  'pyproject.toml', 'requirements.txt', '.env.example',
];

function readKeyFiles(unitPath: string): string {
  const snippets: string[] = [];
  let totalChars = 0;
  const MAX_PER_FILE = 2000;
  const MAX_TOTAL = 8000;

  for (const fileName of KEY_FILES) {
    if (totalChars >= MAX_TOTAL) break;
    const filePath = path.join(unitPath, fileName);
    if (!fs.existsSync(filePath)) continue;

    try {
      const content = fs.readFileSync(filePath, 'utf-8').slice(0, MAX_PER_FILE);
      snippets.push(`=== ${fileName} ===\n${content}`);
      totalChars += content.length;
    } catch { /* ignore */ }
  }

  return snippets.join('\n\n');
}

function buildPrompt(unitName: string, unitPath: string, keyFileContent: string): string {
  return `You are analyzing a code unit named "${unitName}" located at "${unitPath}".

Here are the key files from this unit:

${keyFileContent || '(no key files found)'}

Generate a concise profile.md for this unit with the following format:

---
name: ${unitName}
stack: <detected stack, e.g. "TypeScript + React" or "Java + Spring Boot">
language: <primary language>
framework: <primary framework if any>
purpose: <one sentence describing what this unit does>
---

## Structure
<2-3 sentences describing the directory structure and organization>

## Conventions
<2-3 sentences describing coding conventions, patterns, naming styles observed>

## Notes
<1-2 sentences with any important notes for an AI agent working on this codebase>

Output ONLY the markdown content, starting with ---.
Max 1500 tokens in response.`;
}

function parseFrontmatter(markdown: string): { frontmatter: ProfileFrontmatter; body: string } {
  const fmMatch = /^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/m.exec(markdown.trim());
  if (!fmMatch) {
    return {
      frontmatter: ProfileFrontmatterSchema.parse({ name: 'unknown' }),
      body: markdown,
    };
  }

  const rawFm = fmMatch[1] ?? '';
  const body = fmMatch[2] ?? '';

  // Simple YAML line-by-line parse for frontmatter (avoid full yaml dep here)
  const fmObj: Record<string, string> = {};
  for (const line of rawFm.split('\n')) {
    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key) fmObj[key] = value;
  }

  const parsed = ProfileFrontmatterSchema.safeParse(fmObj);
  return {
    frontmatter: parsed.success ? parsed.data : ProfileFrontmatterSchema.parse({ name: fmObj['name'] ?? 'unknown' }),
    body,
  };
}

export async function generateProfile(unitPath: string, unitName: string): Promise<GeneratedProfile> {
  const keyFileContent = readKeyFiles(unitPath);
  const prompt = buildPrompt(unitName, unitPath, keyFileContent);

  const { text } = await runOneshot({
    prompt,
    cwd: unitPath,
    maxTurns: 1,
  });

  const { frontmatter, body } = parseFrontmatter(text);

  // Reconstruct full markdown
  const fmLines = Object.entries(frontmatter)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${v}`);
  const markdown = `---\n${fmLines.join('\n')}\n---\n${body}`;

  return { frontmatter, markdown };
}

export async function generateAndSaveProfile(unitPath: string, unitName: string): Promise<string> {
  const { markdown } = await generateProfile(unitPath, unitName);

  const aiOfficeDir = path.join(unitPath, '.aioffice');
  fs.mkdirSync(aiOfficeDir, { recursive: true });

  const profilePath = path.join(aiOfficeDir, 'profile.md');
  fs.writeFileSync(profilePath, markdown, 'utf-8');

  return profilePath;
}

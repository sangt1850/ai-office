import { parse as parseYaml } from 'yaml';

export interface FrontmatterDoc {
  /** Parsed YAML object ({} when absent or invalid) */
  data: Record<string, unknown>;
  body: string;
  hasFrontmatter: boolean;
  error: string | null;
}

const FM = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export function parseFrontmatter(text: string): FrontmatterDoc {
  const m = FM.exec(text);
  if (!m) return { data: {}, body: text, hasFrontmatter: false, error: null };
  const body = text.slice(m[0].length);
  try {
    const parsed = parseYaml(m[1] ?? '') as unknown;
    if (parsed === null || parsed === undefined) return { data: {}, body, hasFrontmatter: true, error: null };
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { data: {}, body, hasFrontmatter: true, error: 'frontmatter는 key: value 형식이어야 합니다' };
    }
    return { data: parsed as Record<string, unknown>, body, hasFrontmatter: true, error: null };
  } catch (err) {
    return { data: {}, body, hasFrontmatter: true, error: `frontmatter YAML 오류: ${(err as Error).message.split('\n')[0]}` };
  }
}

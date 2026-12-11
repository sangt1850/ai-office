/**
 * Hide personal data and secrets in log text (ARCHITECTURE 17).
 * Applied before storing a sample and again before sending anything to Claude.
 */
import { applyRules, maskSecrets } from '../../secret-mask.js';

const PII_RULES: { name: string; re: RegExp; to: string | ((m: string, ...g: string[]) => string) }[] = [
  { name: 'email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, to: '<EMAIL>' },
  // 주민등록번호 / 외국인등록번호 형태
  { name: 'rrn', re: /\b\d{6}[- ]?[1-8]\d{6}\b/g, to: '<RRN>' },
  // 카드번호 형태
  { name: 'card', re: /\b\d{4}[- ]\d{4}[- ]\d{4}[- ]\d{4}\b|\b\d{16}\b/g, to: '<CARD>' },
  // 전화번호 (휴대폰·지역번호)
  { name: 'phone', re: /\b0(?:1[016789]|2|[3-6][1-5]|70)[- ]?\d{3,4}[- ]?\d{4}\b/g, to: '<PHONE>' },
  // 사업자등록번호 형태
  { name: 'bizno', re: /\b\d{3}-\d{2}-\d{5}\b/g, to: '<BIZNO>' },
];

/** Secrets first (shared with hook payload masking), then personal data. */
export function maskText(text: string): string {
  return applyRules(maskSecrets(text), PII_RULES);
}

/** Replace SQL literal values with '?' (strings, numbers in comparisons and lists). */
export function maskSqlLiterals(sql: string): string {
  return sql
    .replace(/'(?:[^']|'')*'/g, '?')
    .replace(/(=|<>|!=|<=|>=|<|>|\bIN\s*\(|,|\bLIKE\s|\bBETWEEN\s|\bAND\s|\bVALUES\s*\()\s*-?\d+(?:\.\d+)?\b/gi, '$1 ?')
    .replace(/\b(LIMIT|OFFSET)\s+\d+/gi, '$1 ?');
}

/** Normalise text for grouping: drop numbers, ids, quoted values. */
export function normalizeForFingerprint(text: string): string {
  return text
    .replace(/'(?:[^']|'')*'|"(?:[^"\\]|\\.)*"/g, '?')
    .replace(/\b([A-Za-z_][\w.]*)=([^\s,;)\]]+)/g, '$1=?')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\b[0-9a-f]{12,}\b/gi, '<hex>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

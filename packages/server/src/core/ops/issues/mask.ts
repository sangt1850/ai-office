/**
 * Hide personal data and secrets in log text (ARCHITECTURE 17).
 * Applied before storing a sample and again before sending anything to Claude.
 */

const RULES: { name: string; re: RegExp; to: string | ((m: string, ...g: string[]) => string) }[] = [
  // JDBC / URL credentials: scheme://user:pass@host
  { name: 'url-cred', re: /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:/@]+):([^\s@/]+)@/gi, to: (_m, scheme) => `${scheme}***:***@` },
  // key=value / "key": "value" secrets
  { name: 'secret-kv', re: /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|authorization|client[_-]?secret)(["']?\s*[:=]\s*["']?)([^\s"',;&)]+)/gi, to: (_m, k, sep) => `${k}${sep}***` },
  { name: 'bearer', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, to: 'Bearer ***' },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, to: '<JWT>' },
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

export function maskText(text: string): string {
  let out = text;
  for (const r of RULES) {
    out = typeof r.to === 'string' ? out.replace(r.re, r.to) : out.replace(r.re, r.to as (m: string, ...g: string[]) => string);
  }
  return out;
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

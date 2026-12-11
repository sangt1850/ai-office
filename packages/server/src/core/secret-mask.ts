/**
 * Hide secrets in free text before it is stored (hook payloads, log samples; ARCHITECTURE 13, 17).
 * Only credentials are masked here; personal data rules live in ops/issues/mask.ts.
 */

type Replacer = string | ((m: string, ...g: string[]) => string);

export const SECRET_RULES: { name: string; re: RegExp; to: Replacer }[] = [
  // JDBC / URL credentials: scheme://user:pass@host
  { name: 'url-cred', re: /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:/@]+):([^\s@/]+)@/gi, to: (_m, scheme) => `${scheme}***:***@` },
  // Token shapes first, so a key=value rule cannot swallow the scheme word and leave the token
  { name: 'bearer', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, to: 'Bearer ***' },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, to: '<JWT>' },
  // env-style assignments: ANTHROPIC_API_KEY=..., GITHUB_TOKEN="...", DB_PASSWORD=...
  { name: 'env-secret', re: /\b([A-Za-z0-9_]*_(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?))(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'&;|]+)/gi, to: (_m, k, sep) => `${k}${sep}***` },
  // key=value / "key": "value" secrets
  { name: 'secret-kv', re: /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|authorization|client[_-]?secret)(["']?\s*[:=]\s*["']?)([^\s"',;&)]+)/gi, to: (_m, k, sep) => `${k}${sep}***` },
  // CLI flags: --password xyz, --token=xyz, -p:secret is not covered (too ambiguous)
  { name: 'secret-flag', re: /(--(?:password|passwd|token|api-key|apikey|secret|client-secret))([ =])(?!-)("[^"]*"|'[^']*'|\S+)/gi, to: (_m, k, sep) => `${k}${sep}***` },
  // Well-known API key shapes (Anthropic/OpenAI, GitHub, GitLab, Slack, AWS, Google)
  { name: 'api-key', re: /\b(?:sk-(?:ant-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b/g, to: '<API_KEY>' },
];

export function applyRules(text: string, rules: { re: RegExp; to: Replacer }[]): string {
  let out = text;
  for (const r of rules) {
    out = typeof r.to === 'string' ? out.replace(r.re, r.to) : out.replace(r.re, r.to as (m: string, ...g: string[]) => string);
  }
  return out;
}

/** Mask credentials (key=value secrets, Bearer/JWT tokens, API keys, URL passwords) in text. */
export function maskSecrets(text: string): string {
  return applyRules(text, SECRET_RULES);
}

/** Deep copy of a JSON-like value with every string passed through maskSecrets. */
export function maskSecretsDeep(value: unknown): unknown {
  if (typeof value === 'string') return maskSecrets(value);
  if (Array.isArray(value)) return value.map(maskSecretsDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskSecretsDeep(v);
    return out;
  }
  return value;
}

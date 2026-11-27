/**
 * Same rules as hook-library/guard-dangerous.mjs (the hook script must stay
 * dependency-free, so the list is mirrored here; a test checks they agree).
 */
const RULES: RegExp[] = [
  /(^|[\s;&|(])git\s+push\b/,
  /(^|[\s;&|(])rm\s+(-[A-Za-z]*r[A-Za-z]*f|-[A-Za-z]*f[A-Za-z]*r|-r\s+-f|-f\s+-r|--recursive\s+--force|--force\s+--recursive)\b/,
  /(^|[\s;&|(])(Remove-Item|rd|rmdir)\b[^\n]*(-Recurse|\/s)\b/i,
  /\bdrop\s+(table|database|schema)\b/i,
  /\btruncate\s+table\b/i,
  /(^|[\s;&|(])git\s+reset\s+--hard\b/,
];

export function verdict(command: string): boolean {
  return RULES.some((r) => r.test(command));
}

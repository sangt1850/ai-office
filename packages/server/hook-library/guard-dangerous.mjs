#!/usr/bin/env node
// aioffice:guard-dangerous — PreToolUse(Bash): block push, recursive force delete, DB drops.
import { readInput, block, allow } from './lib.mjs';

export const RULES = [
  { re: /(^|[\s;&|(])git\s+push\b/, why: 'git push는 사람이 직접 합니다' },
  { re: /(^|[\s;&|(])rm\s+(-[A-Za-z]*r[A-Za-z]*f|-[A-Za-z]*f[A-Za-z]*r|-r\s+-f|-f\s+-r|--recursive\s+--force|--force\s+--recursive)\b/, why: 'rm -rf는 차단되어 있습니다. 지울 파일을 하나씩 지정하세요' },
  { re: /(^|[\s;&|(])(Remove-Item|rd|rmdir)\b[^\n]*(-Recurse|\/s)\b/i, why: '폴더 통째 삭제는 차단되어 있습니다' },
  { re: /\bdrop\s+(table|database|schema)\b/i, why: 'DROP TABLE/DATABASE는 차단되어 있습니다' },
  { re: /\btruncate\s+table\b/i, why: 'TRUNCATE TABLE은 차단되어 있습니다' },
  { re: /(^|[\s;&|(])git\s+reset\s+--hard\b/, why: 'git reset --hard는 차단되어 있습니다' },
];

export function verdict(command) {
  const cmd = String(command ?? '');
  for (const r of RULES) if (r.re.test(cmd)) return r.why;
  return null;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const input = await readInput();
  if (input.tool_name !== 'Bash') allow();
  const why = verdict(input.tool_input?.command);
  if (why) await block('guard-dangerous', `AI Office 위험 명령 차단: ${why}. (명령: ${String(input.tool_input?.command).slice(0, 200)})`);
  allow();
}

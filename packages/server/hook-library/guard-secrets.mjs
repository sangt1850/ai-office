#!/usr/bin/env node
// aioffice:guard-secrets — PreToolUse(Read|Edit|Write|MultiEdit|Bash): block secret files.
import { readInput, block, allow } from './lib.mjs';

const SECRET_FILE = /(^|[\\/])(\.env(\.(?!example\b|sample\b|template\b)[\w.-]+)?|[^\\/]+\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|ed25519|ecdsa)(?!\.pub)|credentials\.json|secrets?[\\/][^\\/]+)$/i;
const SECRET_IN_CMD = /(^|[\s'"=<>|;&(])(\S*[\\/])?(\.env(\.(?!example\b|sample\b|template\b)[\w.-]+)?|\S+\.(pem|key|p12|pfx|jks)|id_(rsa|ed25519|ecdsa)(?!\.pub))(?=$|[\s'"|;&)>])/i;

export function verdict(toolName, toolInput) {
  if (!toolInput) return null;
  if (toolName === 'Bash') {
    const cmd = String(toolInput.command ?? '');
    return SECRET_IN_CMD.test(cmd) ? '비밀 파일(.env, 키 파일)을 명령에서 다루지 않습니다' : null;
  }
  const p = String(toolInput.file_path ?? toolInput.path ?? toolInput.notebook_path ?? '');
  return p && SECRET_FILE.test(p) ? `비밀 파일은 열거나 고치지 않습니다: ${p}` : null;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const input = await readInput();
  const why = verdict(input.tool_name, input.tool_input);
  if (why) await block('guard-secrets', `AI Office 비밀 파일 보호: ${why}`);
  allow();
}

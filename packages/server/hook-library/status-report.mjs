#!/usr/bin/env node
// AI Office status reporter (aioffice:status-report).
// Installed by AI Office into .claude/settings.local.json. It forwards the hook
// payload to the local AI Office server so the UI can show terminal status.
//
// Rules: never block Claude Code. No stdout output (some hook stdout is added to
// the model context). Always exit 0. Do nothing when not started by AI Office.

const url = process.env.AIOFFICE_URL;
const terminalId = process.env.AIOFFICE_TERMINAL_ID;
const projectId = process.env.AIOFFICE_PROJECT_ID;

if (!url || !terminalId) process.exit(0);

const hardStop = setTimeout(() => process.exit(0), 3000);
hardStop.unref?.();

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { buf += d; });
process.stdin.on('error', () => process.exit(0));
process.stdin.on('end', async () => {
  try {
    const payload = JSON.parse(buf);
    const event = typeof payload.hook_event_name === 'string' ? payload.hook_event_name : 'unknown';
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    await fetch(`${url.replace(/\/$/, '')}/api/hooks/${encodeURIComponent(event)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ terminalId, projectId, payload }),
      signal: ctrl.signal,
    }).catch(() => {});
    clearTimeout(t);
  } catch {
    // ignore: malformed input or server down
  }
  process.exit(0);
});

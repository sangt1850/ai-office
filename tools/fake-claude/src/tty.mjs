#!/usr/bin/env node
// Fake interactive claude for terminal tests. Prints a JSON line describing
// how it was started, echoes input, exits on two Ctrl-C presses.
const info = {
  fake: 'tty',
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  env: {
    AIOFFICE_URL: process.env.AIOFFICE_URL ?? null,
    AIOFFICE_PROJECT_ID: process.env.AIOFFICE_PROJECT_ID ?? null,
    AIOFFICE_TERMINAL_ID: process.env.AIOFFICE_TERMINAL_ID ?? null,
    CLAUDECODE: process.env.CLAUDECODE ?? null,
    CLAUDE_CODE_CHILD_SESSION: process.env.CLAUDE_CODE_CHILD_SESSION ?? null,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR ?? null,
  },
};
process.stdout.write(`FAKE-TTY ${JSON.stringify(info)}\r\n> `);
let ctrlC = 0;
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  if (d.includes('\x03')) {
    ctrlC += 1;
    if (ctrlC >= 2) { process.stdout.write('\r\nbye\r\n'); process.exit(0); }
    return;
  }
  ctrlC = 0;
  process.stdout.write(`echo:${d}`);
});

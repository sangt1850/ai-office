// Run the live E2E specs (real claude, small haiku calls) on any shell.
import { spawn } from 'node:child_process';
const child = spawn('npx', ['playwright', 'test', ...process.argv.slice(2)], { stdio: 'inherit', shell: true, env: { ...process.env, E2E_LIVE: '1' } });
child.on('exit', (code) => process.exit(code ?? 1));

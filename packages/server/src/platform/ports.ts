/**
 * Listening TCP ports and the process that owns each (ARCHITECTURE 16).
 * Linux: `ss -ltnpH` (fallback /proc/net/tcp*). Windows: `netstat -ano -p TCP` + TCPv6.
 */
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { IS_LINUX, IS_WIN } from './sysinfo.js';

export interface ListenPort { port: number; address: string; pid: number }

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding: 'utf-8', timeout: 15_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

function splitHostPort(s: string): { address: string; port: number } | null {
  const i = s.lastIndexOf(':');
  if (i < 0) return null;
  const port = Number(s.slice(i + 1));
  if (!Number.isInteger(port)) return null;
  return { address: s.slice(0, i).replace(/^\[|\]$/g, ''), port };
}

/** `ss -ltnpH`: "LISTEN 0 511 0.0.0.0:4000 0.0.0.0:* users:(("node",pid=12,fd=20))" */
export function parseSs(text: string): ListenPort[] {
  const out: ListenPort[] = [];
  for (const line of text.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4 || cols[0] !== 'LISTEN') continue;
    const hp = splitHostPort(cols[3]!.replace(/%\S+?(?=:\d+$)/, ''));
    if (!hp) continue;
    const pids = [...line.matchAll(/pid=(\d+)/g)].map((m) => Number(m[1]));
    for (const pid of pids.length ? [...new Set(pids)] : [0]) out.push({ ...hp, pid });
  }
  return dedupe(out);
}

/** `netstat -ano -p TCP`: "  TCP    0.0.0.0:135    0.0.0.0:0    LISTENING    1234" */
export function parseNetstat(text: string): ListenPort[] {
  const out: ListenPort[] = [];
  for (const line of text.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || cols[0] !== 'TCP' || cols[3] !== 'LISTENING') continue;
    const hp = splitHostPort(cols[1]!);
    if (!hp) continue;
    out.push({ ...hp, pid: Number(cols[4]) || 0 });
  }
  return dedupe(out);
}

/** /proc/net/tcp{,6}: listening sockets (state 0A) with their inode. */
export function parseProcNetTcp(text: string): { port: number; address: string; inode: string }[] {
  const out: { port: number; address: string; inode: string }[] = [];
  for (const line of text.split('\n').slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10 || cols[3] !== '0A') continue;
    const [addrHex, portHex] = (cols[1] ?? '').split(':');
    if (!addrHex || !portHex) continue;
    let address = addrHex;
    if (addrHex.length === 8) {
      address = [0, 2, 4, 6].map((i) => parseInt(addrHex.slice(i, i + 2), 16)).reverse().join('.');
    } else if (/^0+$/.test(addrHex)) {
      address = '::';
    }
    out.push({ port: parseInt(portHex, 16), address, inode: cols[9]! });
  }
  return out;
}

function dedupe(list: ListenPort[]): ListenPort[] {
  const seen = new Set<string>();
  return list.filter((p) => {
    const k = `${p.address}|${p.port}|${p.pid}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => a.port - b.port);
}

function linuxFromProc(): ListenPort[] {
  const socks: { port: number; address: string; inode: string }[] = [];
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
    try { socks.push(...parseProcNetTcp(fs.readFileSync(f, 'utf-8'))); } catch { /* missing */ }
  }
  const byInode = new Map<string, number>();
  const wanted = new Set(socks.map((s) => s.inode));
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    let fds: string[] = [];
    try { fds = fs.readdirSync(`/proc/${d}/fd`); } catch { continue; }
    for (const fd of fds) {
      try {
        const m = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${d}/fd/${fd}`));
        if (m && wanted.has(m[1]!)) byInode.set(m[1]!, Number(d));
      } catch { /* closed */ }
    }
  }
  return dedupe(socks.map((s) => ({ port: s.port, address: s.address, pid: byInode.get(s.inode) ?? 0 })));
}

export async function listListening(): Promise<ListenPort[]> {
  if (IS_WIN) {
    const [v4, v6] = await Promise.all([run('netstat', ['-ano', '-p', 'TCP']).catch(() => ''), run('netstat', ['-ano', '-p', 'TCPv6']).catch(() => '')]);
    return parseNetstat(`${v4}\n${v6}`);
  }
  if (IS_LINUX) {
    try { return parseSs(await run('ss', ['-ltnpH'])); } catch { return linuxFromProc(); }
  }
  // macOS
  try {
    const text = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']);
    const out: ListenPort[] = [];
    let pid = 0;
    for (const line of text.split('\n')) {
      if (line.startsWith('p')) pid = Number(line.slice(1));
      if (line.startsWith('n')) { const hp = splitHostPort(line.slice(1)); if (hp) out.push({ ...hp, pid }); }
    }
    return dedupe(out);
  } catch { return []; }
}

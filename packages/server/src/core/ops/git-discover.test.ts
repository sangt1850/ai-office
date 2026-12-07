import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findSshKeys, parseCredentialLine } from './git-discover.js';

describe('parseCredentialLine', () => {
  it('keeps host and user and drops the secret', () => {
    const r = parseCredentialLine('https://sangt1850:ghp_SECRET123@github.com');
    expect(r).toEqual({ host: 'github.com', username: 'sangt1850', protocol: 'https' });
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });
  it('decodes user names and keeps a port', () => {
    expect(parseCredentialLine('https://kim%40corp:pw@git.corp.test:8443')).toEqual({ host: 'git.corp.test:8443', username: 'kim@corp', protocol: 'https' });
  });
  it('ignores comments, blanks, lines without a user and other schemes', () => {
    for (const l of ['', '# note', 'https://github.com', 'ssh://git@github.com', 'garbage']) expect(parseCredentialLine(l)).toBeNull();
  });
});

describe('findSshKeys', () => {
  let dir = '';
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = ''; });

  it('lists private keys that have a .pub and skips the rest', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aioffice-ssh-'));
    const ssh = path.join(dir, '.ssh');
    fs.mkdirSync(ssh);
    for (const f of ['id_ed25519', 'id_ed25519.pub', 'known_hosts', 'config', 'orphan.pub']) fs.writeFileSync(path.join(ssh, f), 'x');
    const keys = findSshKeys(dir);
    expect(keys).toHaveLength(1);
    expect(keys[0]!.endsWith('/.ssh/id_ed25519')).toBe(true);
  });
  it('returns nothing when there is no .ssh folder', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aioffice-ssh-'));
    expect(findSshKeys(dir)).toEqual([]);
  });
});

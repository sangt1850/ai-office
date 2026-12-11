/**
 * Path helpers that differ per OS: the home directory, path equality and directory links.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The user's home directory (USERPROFILE on Windows, HOME elsewhere; os.homedir() reads both). */
export function homeDir(): string {
  return os.homedir();
}

/** Windows and macOS file systems are case-insensitive by default; Linux is not. */
export const PATHS_CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

/** Normalized form of a path for comparison: absolute, forward slashes, no trailing slash, case folded where the OS does. */
export function pathKey(p: string): string {
  const s = path.resolve(p).replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
  return PATHS_CASE_INSENSITIVE ? s.toLowerCase() : s;
}

/** Do two paths name the same location (case-insensitive only on win32/darwin)? */
export function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b);
}

/**
 * Link a directory: a junction on Windows (no admin rights or developer mode needed),
 * a directory symlink elsewhere. Throws when the link cannot be created.
 */
export function linkDir(target: string, linkPath: string): void {
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

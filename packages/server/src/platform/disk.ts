/**
 * Mounted filesystems and their capacity (ARCHITECTURE 15).
 */
import fs from 'node:fs';
import { IS_LINUX, IS_WIN } from './sysinfo.js';

export interface DiskInfo {
  mount: string;
  device: string;
  fsType: string;
  total: number;
  free: number;
  used: number;
}

const REAL_FS = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'zfs', 'f2fs', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'fuseblk', 'apfs', 'hfs', 'jfs', 'reiserfs']);

/** Parse /proc/mounts into real (block-backed) filesystems, one per device. */
export function parseMounts(text: string): { device: string; mount: string; fsType: string }[] {
  const seen = new Set<string>();
  const out: { device: string; mount: string; fsType: string }[] = [];
  for (const line of text.split('\n')) {
    const [device, mountRaw, fsType] = line.split(' ');
    if (!device || !mountRaw || !fsType) continue;
    if (!REAL_FS.has(fsType)) continue;
    // Snap/loop images are read-only squashfs anyway; skip loop devices
    if (device.startsWith('/dev/loop')) continue;
    // /proc/mounts escapes spaces as \040
    const mount = mountRaw.replace(/\\040/g, ' ');
    if (mount.startsWith('/boot/efi') || mount.startsWith('/snap/')) continue;
    if (seen.has(device)) continue;
    seen.add(device);
    out.push({ device, mount, fsType });
  }
  return out;
}

async function statfs(mount: string): Promise<{ total: number; free: number } | null> {
  try {
    const s = await fs.promises.statfs(mount);
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    return null;
  }
}

export async function listDisks(): Promise<DiskInfo[]> {
  let mounts: { device: string; mount: string; fsType: string }[] = [];
  if (IS_LINUX) {
    try { mounts = parseMounts(fs.readFileSync('/proc/mounts', 'utf-8')); } catch { mounts = [{ device: '', mount: '/', fsType: '' }]; }
  } else if (IS_WIN) {
    // C..Z; skip floppy letters. statfs on an empty card reader fails fast.
    for (let c = 67; c <= 90; c++) {
      const letter = String.fromCharCode(c);
      const root = `${letter}:\\`;
      if (fs.existsSync(root)) mounts.push({ device: `${letter}:`, mount: root, fsType: '' });
    }
  } else {
    mounts = [{ device: '', mount: '/', fsType: '' }];
  }
  const out: DiskInfo[] = [];
  for (const m of mounts) {
    const s = await statfs(m.mount);
    if (!s || s.total <= 0) continue;
    out.push({ ...m, total: s.total, free: s.free, used: s.total - s.free });
  }
  return out;
}

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  text: string;
  /** 1-based line number in the old / new text */
  oldNo: number | null;
  newNo: number | null;
}

function splitLines(s: string): string[] {
  if (s === '') return [];
  const lines = s.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Line diff using LCS. Fine for config/markdown sized files. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const n = a.length;
  const m = b.length;
  // Fall back to "replace all" for very large inputs to keep the UI responsive
  if (n * m > 4_000_000) {
    return [
      ...a.map((t, i) => ({ kind: 'del' as const, text: t, oldNo: i + 1, newNo: null })),
      ...b.map((t, i) => ({ kind: 'add' as const, text: t, oldNo: null, newNo: i + 1 })),
    ];
  }
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ kind: 'same', text: a[i]!, oldNo: i + 1, newNo: j + 1 }); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) { out.push({ kind: 'del', text: a[i]!, oldNo: i + 1, newNo: null }); i++; }
    else { out.push({ kind: 'add', text: b[j]!, oldNo: null, newNo: j + 1 }); j++; }
  }
  while (i < n) { out.push({ kind: 'del', text: a[i]!, oldNo: i + 1, newNo: null }); i++; }
  while (j < m) { out.push({ kind: 'add', text: b[j]!, oldNo: null, newNo: j + 1 }); j++; }
  return out;
}

/** Collapse long runs of unchanged lines, keeping `context` lines around changes. */
export function withContext(lines: DiffLine[], context = 3): Array<DiffLine | { kind: 'gap'; count: number }> {
  const changed = lines.map((l) => l.kind !== 'same');
  const keep = lines.map((_, idx) => {
    for (let k = Math.max(0, idx - context); k <= Math.min(lines.length - 1, idx + context); k++) if (changed[k]) return true;
    return false;
  });
  const out: Array<DiffLine | { kind: 'gap'; count: number }> = [];
  let gap = 0;
  lines.forEach((l, idx) => {
    if (keep[idx]) {
      if (gap) { out.push({ kind: 'gap', count: gap }); gap = 0; }
      out.push(l);
    } else gap++;
  });
  if (gap) out.push({ kind: 'gap', count: gap });
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  return { added: lines.filter((l) => l.kind === 'add').length, removed: lines.filter((l) => l.kind === 'del').length };
}

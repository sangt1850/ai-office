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

/**
 * Line diff using LCS. The common head and tail are matched first, so a source file with a few edits only
 * runs LCS over the changed middle.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const out: DiffLine[] = [];
  for (let k = 0; k < head; k++) out.push({ kind: 'same', text: a[k]!, oldNo: k + 1, newNo: k + 1 });
  for (const l of lcsDiff(a.slice(head, a.length - tail), b.slice(head, b.length - tail))) {
    out.push({ ...l, oldNo: l.oldNo === null ? null : l.oldNo + head, newNo: l.newNo === null ? null : l.newNo + head });
  }
  for (let k = tail; k > 0; k--) out.push({ kind: 'same', text: a[a.length - k]!, oldNo: a.length - k + 1, newNo: b.length - k + 1 });
  return out;
}

function lcsDiff(a: string[], b: string[]): DiffLine[] {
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

/** One row of a side-by-side diff: the old line on the left, the new one on the right. */
export interface SideRow { left: DiffLine | null; right: DiffLine | null; changed: boolean }
export type SideItem = { kind: 'row'; row: SideRow } | { kind: 'gap'; rows: SideRow[] };

/** Pair removed and added lines of each change block into rows. */
export function sideBySide(lines: DiffLine[]): SideRow[] {
  const rows: SideRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (l.kind === 'same') { rows.push({ left: l, right: l, changed: false }); i++; continue; }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind !== 'same') {
      const x = lines[i]!;
      (x.kind === 'del' ? dels : adds).push(x);
      i++;
    }
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k] ?? null, right: adds[k] ?? null, changed: true });
  }
  return rows;
}

/** Hide long unchanged runs, keeping `context` rows around changes; hidden rows stay in the gap to expand. */
export function collapseRows(rows: SideRow[], context = 4): SideItem[] {
  const keep = rows.map(() => false);
  rows.forEach((r, idx) => {
    if (!r.changed) return;
    for (let k = Math.max(0, idx - context); k <= Math.min(rows.length - 1, idx + context); k++) keep[k] = true;
  });
  const out: SideItem[] = [];
  let gap: SideRow[] = [];
  rows.forEach((r, idx) => {
    if (keep[idx]) {
      if (gap.length) { out.push(gap.length <= 2 ? { kind: 'row', row: gap[0]! } : { kind: 'gap', rows: gap }); if (gap.length === 2) out.push({ kind: 'row', row: gap[1]! }); gap = []; }
      out.push({ kind: 'row', row: r });
    } else gap.push(r);
  });
  if (gap.length) out.push({ kind: 'gap', rows: gap });
  return out;
}

/**
 * Lane layout for a commit graph (newest first). Each row knows the lanes crossing its top half (into the
 * commit or passing by) and its bottom half (out to parents or passing by), so a row can draw itself alone.
 */
export interface GraphEdge { from: number; to: number; lane: number }
export interface GraphRow { col: number; top: GraphEdge[]; bottom: GraphEdge[]; width: number }

export function layoutGraph(commits: { hash: string; parents: string[] }[]): GraphRow[] {
  let lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  const free = () => { const i = lanes.indexOf(null); return i === -1 ? lanes.length : i; };
  for (const c of commits) {
    let col = lanes.indexOf(c.hash);
    if (col === -1) { col = free(); lanes[col] = c.hash; }
    const before = lanes.slice();
    const top: GraphEdge[] = [];
    before.forEach((h, i) => {
      if (h === null) return;
      top.push(h === c.hash ? { from: i, to: col, lane: i } : { from: i, to: i, lane: i });
    });
    // every lane that was waiting for this commit ends here
    lanes = lanes.map((h) => (h === c.hash ? null : h));
    const outFromNode = new Set<number>();
    c.parents.forEach((p, k) => {
      const existing = lanes.indexOf(p);
      if (existing !== -1) { outFromNode.add(existing); return; }
      const slot = k === 0 && lanes[col] === null ? col : free();
      lanes[slot] = p;
      outFromNode.add(slot);
    });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    const bottom: GraphEdge[] = [];
    lanes.forEach((h, j) => {
      if (h === null) return;
      const passing = before[j] === h && h !== c.hash;
      if (passing) bottom.push({ from: j, to: j, lane: j });
      if (outFromNode.has(j) && !(passing && j === col)) bottom.push({ from: col, to: j, lane: j });
    });
    const width = Math.max(col + 1, before.length, lanes.length);
    rows.push({ col, top, bottom, width });
  }
  return rows;
}

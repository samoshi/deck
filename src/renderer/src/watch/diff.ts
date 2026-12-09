// A small line diff: longest common subsequence on lines, after trimming the
// shared head and tail. Fine for the few hundred lines an edit carries; callers
// fall back to plain before/after past LIMIT lines a side.

export const LIMIT = 1500;

export interface DiffLine { type: "same" | "add" | "del"; text: string; old?: number; new?: number }

const lines = (text: string) => (text === "" ? [] : text.replace(/\r\n/g, "\n").split("\n"));

export function lineDiff(before: string, after: string): DiffLine[] | null {
  const a = lines(before);
  const b = lines(after);
  if (a.length > LIMIT || b.length > LIMIT) return null;
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const n = x.length;
  const m = y.length;
  const w = m + 1;
  const table = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[i * w + j] = x[i] === y[j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);

  const out: DiffLine[] = [];
  let o = 1;
  let nw = 1;
  for (let k = 0; k < head; k++) out.push({ type: "same", text: a[k], old: o++, new: nw++ });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { out.push({ type: "same", text: x[i], old: o++, new: nw++ }); i++; j++; }
    else if (j < m && (i >= n || table[i * w + j + 1] >= table[(i + 1) * w + j])) { out.push({ type: "add", text: y[j], new: nw++ }); j++; }
    else { out.push({ type: "del", text: x[i], old: o++ }); i++; }
  }
  for (let k = a.length - tail; k < a.length; k++) out.push({ type: "same", text: a[k], old: o++, new: nw++ });
  // Within a changed block, show removals before additions.
  return regroup(out);
}

function regroup(diff: DiffLine[]): DiffLine[] {
  const out: DiffLine[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = () => { out.push(...dels, ...adds); dels = []; adds = []; };
  for (const line of diff) {
    if (line.type === "same") { flush(); out.push(line); }
    else (line.type === "del" ? dels : adds).push(line);
  }
  flush();
  return out;
}

export function diffStats(diff: DiffLine[]) {
  let add = 0;
  let del = 0;
  for (const l of diff) if (l.type === "add") add++; else if (l.type === "del") del++;
  return { add, del };
}

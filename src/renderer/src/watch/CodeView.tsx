import { useMemo } from "react";
import { shortPath } from "../../../shared/activity.js";
import { Icon } from "../board/icons.js";
import { DiffView } from "./DiffView.js";
import { Empty } from "./FocusPane.js";
import { ago, clock, isEdit, type Row } from "./model.js";

// Code: the diff of the latest (or chosen) edit, full width, with the files
// edited lately as chips to jump between them.

export function CodeView({ rows, selected, onSelect, now }: { rows: Row[]; selected?: number; onSelect: (seq: number) => void; now: number }) {
  const edits = useMemo(() => rows.filter(isEdit), [rows]);
  const found = edits.findIndex((r) => r.seq === selected);
  const index = found >= 0 ? found : edits.length - 1;
  const current = edits[index];
  const files = useMemo(() => {
    const seen = new Map<string, Row>();
    for (let i = edits.length - 1; i >= 0 && seen.size < 15; i--) { const f = edits[i].event.file ?? ""; if (!seen.has(f)) seen.set(f, edits[i]); }
    return [...seen.entries()];
  }, [edits]);

  if (!current) return <Empty icon="pencil" title="No edits yet">When Claude edits or writes a file, the change shows here as a diff.</Empty>;
  const go = (step: number) => { const next = edits[index + step]; if (next) onSelect(next.seq); };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5">
          {files.map(([file, row]) => {
            const active = (current.event.file ?? "") === file;
            return (
              <button key={file} onClick={() => onSelect(row.seq)} title={file}
                className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] ${active ? "border-green/40 bg-green/10 text-ink" : "border-edge2 bg-card text-mut hover:border-edge3 hover:text-soft"}`}>
                <span className="h-1.5 w-1.5 rounded-full bg-green/80" />{file ? shortPath(file) : "(no file)"}
              </button>
            );
          })}
        </div>
        <span className="shrink-0 text-[10.5px] tabular-nums text-dim">{index + 1} / {edits.length}</span>
        <button onClick={() => go(-1)} disabled={index <= 0} aria-label="Previous edit" className="rounded p-1 text-dim hover:bg-card2 hover:text-ink disabled:opacity-30"><Icon name="chevronDown" size={12} className="rotate-90" /></button>
        <button onClick={() => go(1)} disabled={index >= edits.length - 1} aria-label="Next edit" className="rounded p-1 text-dim hover:bg-card2 hover:text-ink disabled:opacity-30"><Icon name="chevronRight" size={12} /></button>
      </div>
      <div className="flex items-center gap-2 px-1 text-[11px] text-dim">
        <span className="text-soft">{current.event.title}</span>
        <span title={clock(current.at)}>· {ago(current.at, now)}</span>
        {current.event.failed && <span className="rounded bg-red/15 px-1 text-[10px] text-red">failed</span>}
      </div>
      <DiffView diffs={current.event.diffs ?? []} file={current.event.file} />
    </div>
  );
}

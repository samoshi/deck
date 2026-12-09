import { useMemo, useState } from "react";
import { DiffView } from "./DiffView.js";
import { Empty, FileText } from "./FocusPane.js";
import { ago, clock, commonDir, isEdit, splitPath, type Row } from "./model.js";

// Files: every file touched in scope, by folder, with how often it was read
// and edited. Picking one shows its current text and its edits.

interface FileInfo { file: string; reads: number; edits: Row[]; lastAt: number }

export function FilesView({ rows, now, wide }: { rows: Row[]; now: number; wide: boolean }) {
  const files = useMemo(() => {
    const map = new Map<string, FileInfo>();
    for (const row of rows) {
      const file = row.event.file;
      if (!file || row.event.kind !== "tool") continue;
      const info = map.get(file) ?? { file, reads: 0, edits: [], lastAt: 0 };
      if (row.category === "read") info.reads++;
      if (row.category === "edit" || row.category === "write") info.edits.push(row);
      info.lastAt = Math.max(info.lastAt, row.at);
      map.set(file, info);
    }
    return [...map.values()];
  }, [rows]);
  const groups = useMemo(() => {
    const root = commonDir(files.map((f) => f.file));
    const byDir = new Map<string, FileInfo[]>();
    for (const f of files) {
      const dir = splitPath(f.file).dir.replace(/\\/g, "/");
      const rel = dir.slice(root.length).replace(/^\//, "") || ".";
      byDir.set(rel, [...(byDir.get(rel) ?? []), f]);
    }
    return { root, dirs: [...byDir.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dir, list]) => [dir, list.sort((x, y) => splitPath(x.file).name.localeCompare(splitPath(y.file).name))] as const) };
  }, [files]);
  const [picked, setPicked] = useState<string | undefined>();
  const [editSeq, setEditSeq] = useState<number | undefined>();
  const current = files.find((f) => f.file === picked);
  const edit = current?.edits.find((r) => r.seq === editSeq);

  if (!files.length) return <Empty icon="folder" title="No files touched yet">Files Claude reads or edits in this scope collect here, grouped by folder.</Empty>;
  return (
    <div className={`flex min-h-0 flex-1 ${wide ? "flex-row" : "flex-col"}`}>
      <div className={`min-h-0 overflow-y-auto ${wide ? "w-[340px] shrink-0 border-r border-edge" : "max-h-[45%] border-b border-edge"} py-2`}>
        {groups.root && <div className="truncate px-3 pb-1 text-[10px] text-dim" title={groups.root}>{groups.root}</div>}
        {groups.dirs.map(([dir, list]) => (
          <div key={dir} className="mb-1.5">
            <div className="truncate px-3 py-0.5 text-[10.5px] uppercase tracking-wide text-dim" title={dir}>{dir}</div>
            {list.map((f) => {
              const active = f.file === picked;
              return (
                <button key={f.file} onClick={() => { setPicked(f.file); setEditSeq(undefined); }} title={f.file}
                  className={`flex w-full items-center gap-2 px-3 py-1 text-left text-[12px] ${active ? "bg-card2 text-ink" : "text-soft hover:bg-card"}`}>
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${f.edits.length ? "bg-green" : "bg-transparent"}`} />
                  <span className="min-w-0 flex-1 truncate">{splitPath(f.file).name}</span>
                  {f.reads > 0 && <span className="shrink-0 text-[10px] text-blue/80" title={`${f.reads} reads`}>{f.reads}r</span>}
                  {f.edits.length > 0 && <span className="shrink-0 text-[10px] text-green/90" title={`${f.edits.length} edits`}>{f.edits.length}e</span>}
                  <span className="w-7 shrink-0 text-right text-[10px] text-dim" title={clock(f.lastAt)}>{ago(f.lastAt, now)}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-3">
        {!current ? <Empty icon="file" title="Pick a file">Its current text opens here, with the edits Claude made to it.</Empty> : (
          <>
            {current.edits.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <button onClick={() => setEditSeq(undefined)} className={`rounded-md border px-2 py-0.5 text-[11px] ${edit ? "border-edge2 text-mut hover:text-soft" : "border-blue/40 bg-blue/10 text-ink"}`}>Current file</button>
                {current.edits.map((r, i) => (
                  <button key={r.seq} onClick={() => setEditSeq(r.seq)} title={r.event.title}
                    className={`rounded-md border px-2 py-0.5 text-[11px] ${edit?.seq === r.seq ? "border-green/40 bg-green/10 text-ink" : "border-edge2 text-mut hover:text-soft"}`}>
                    Edit {i + 1} · {ago(r.at, now)}
                  </button>
                ))}
              </div>
            )}
            {edit && isEdit(edit) ? <DiffView diffs={edit.event.diffs ?? []} file={current.file} /> : <FileText file={current.file} refresh={current.lastAt} />}
          </>
        )}
      </div>
    </div>
  );
}

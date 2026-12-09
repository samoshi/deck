import { useMemo, useState } from "react";
import type { ActivityDiff } from "../../../shared/activity.js";
import { Icon } from "../board/icons.js";
import { diffStats, lineDiff, type DiffLine } from "./diff.js";
import { copy } from "./model.js";

// A unified diff of one Edit, MultiEdit or Write: the file path on top with a
// copy button, then each change stacked. Long unchanged runs fold away.

const CONTEXT = 3;

export function PathHeader({ file, children }: { file?: string; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-edge bg-panel px-3 py-1.5">
      <Icon name="file" size={12} className="text-dim" />
      <span className="min-w-0 flex-1 truncate text-[12px] text-soft" title={file}>{file ?? "(no file)"}</span>
      {children}
      {file && (
        <button onClick={() => { copy(file); setCopied(true); setTimeout(() => setCopied(false), 1200); }} aria-label="Copy path" title="Copy path"
          className="shrink-0 rounded p-1 text-dim hover:bg-card2 hover:text-ink">
          <Icon name={copied ? "check" : "link"} size={12} className={copied ? "text-green" : ""} />
        </button>
      )}
    </div>
  );
}

export function DiffView({ diffs, file }: { diffs: ActivityDiff[]; file?: string }) {
  const parts = useMemo(() => diffs.map((d) => ({ diff: d, lines: lineDiff(d.before, d.after) })), [diffs]);
  const totals = parts.reduce((t, p) => { const s = p.lines ? diffStats(p.lines) : { add: 0, del: 0 }; return { add: t.add + s.add, del: t.del + s.del }; }, { add: 0, del: 0 });
  return (
    <div data-diff className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-edge2 bg-bg">
      <PathHeader file={file}>
        <span className="shrink-0 text-[11px] text-green">+{totals.add}</span>
        <span className="shrink-0 text-[11px] text-red">-{totals.del}</span>
      </PathHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        {parts.map((part, index) => (
          <div key={index} className={index ? "border-t border-dashed border-edge2" : ""}>
            {parts.length > 1 && <div className="px-3 pt-1.5 text-[10px] uppercase tracking-wide text-dim">Change {index + 1} of {parts.length}</div>}
            {part.lines ? <Unified lines={part.lines} /> : <Plain diff={part.diff} />}
          </div>
        ))}
      </div>
    </div>
  );
}

type Piece = { kind: "line"; line: DiffLine } | { kind: "fold"; lines: DiffLine[] };

function pieces(lines: DiffLine[]): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type !== "same") { out.push({ kind: "line", line: lines[i++] }); continue; }
    let j = i;
    while (j < lines.length && lines[j].type === "same") j++;
    const run = lines.slice(i, j);
    const keepHead = i === 0 ? 0 : CONTEXT;
    const keepTail = j === lines.length ? 0 : CONTEXT;
    if (run.length > keepHead + keepTail + 2) {
      run.slice(0, keepHead).forEach((line) => out.push({ kind: "line", line }));
      out.push({ kind: "fold", lines: run.slice(keepHead, run.length - keepTail) });
      run.slice(run.length - keepTail).forEach((line) => out.push({ kind: "line", line }));
    } else run.forEach((line) => out.push({ kind: "line", line }));
    i = j;
  }
  return out;
}

function Unified({ lines }: { lines: DiffLine[] }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  if (!lines.length) return <div className="px-3 py-2 text-[11px] text-dim">No change in text.</div>;
  return (
    <table className="w-full border-collapse font-mono text-[11.5px] leading-[18px]">
      <tbody>
        {pieces(lines).map((piece, index) =>
          piece.kind === "line" ? <LineRow key={index} line={piece.line} />
            : open.has(index) ? piece.lines.map((line, k) => <LineRow key={`${index}.${k}`} line={line} />)
              : (
                <tr key={index}>
                  <td colSpan={4} className="bg-card/60 px-3 py-0.5">
                    <button onClick={() => setOpen(new Set(open).add(index))} className="flex items-center gap-1.5 text-[11px] text-dim hover:text-soft">
                      <Icon name="expand" size={11} /> {piece.lines.length} unchanged lines
                    </button>
                  </td>
                </tr>
              ))}
      </tbody>
    </table>
  );
}

function LineRow({ line }: { line: DiffLine }) {
  const tone = line.type === "add" ? "bg-green/10" : line.type === "del" ? "bg-red/10" : "";
  const sign = line.type === "add" ? "+" : line.type === "del" ? "-" : " ";
  const signTone = line.type === "add" ? "text-green" : line.type === "del" ? "text-red" : "text-dim";
  return (
    <tr className={tone}>
      <td className="w-10 select-none px-1.5 text-right align-top text-[10.5px] text-dim/70">{line.old ?? ""}</td>
      <td className="w-10 select-none px-1.5 text-right align-top text-[10.5px] text-dim/70">{line.new ?? ""}</td>
      <td className={`w-4 select-none align-top ${signTone}`}>{sign}</td>
      <td className="whitespace-pre-wrap break-all pr-3 align-top text-soft">{line.text || " "}</td>
    </tr>
  );
}

function Plain({ diff }: { diff: ActivityDiff }) {
  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="text-[11px] text-dim">Too long to diff line by line; showing before and after.</div>
      {diff.before && <CodeLines text={diff.before} tone="bg-red/10" label="Before" />}
      <CodeLines text={diff.after} tone="bg-green/10" label="After" />
    </div>
  );
}

/** Text with line numbers, for a file's content or a plain before/after. */
export function CodeLines({ text, tone = "", label, max }: { text: string; tone?: string; label?: string; max?: number }) {
  const all = text.replace(/\r\n/g, "\n").split("\n");
  const shown = max ? all.slice(0, max) : all;
  return (
    <div className={`rounded ${tone}`}>
      {label && <div className="px-3 pt-1 text-[10px] uppercase tracking-wide text-dim">{label}</div>}
      <table className="w-full border-collapse font-mono text-[11.5px] leading-[18px]">
        <tbody>
          {shown.map((line, i) => (
            <tr key={i}>
              <td className="w-12 select-none px-2 text-right align-top text-[10.5px] text-dim/70">{i + 1}</td>
              <td className="whitespace-pre-wrap break-all pr-3 align-top text-soft">{line || " "}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {max && all.length > max && <div className="px-3 py-1.5 text-[11px] text-dim">{all.length - max} more lines not shown.</div>}
    </div>
  );
}

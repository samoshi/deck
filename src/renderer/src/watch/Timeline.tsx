import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { shortPath } from "../../../shared/activity.js";
import { Icon } from "../board/icons.js";
import { ago, clock, styleOf, type Row } from "./model.js";

// The activity timeline: newest at the bottom, pinned there while the person
// reads the end, left alone (with an "N new" chip) once they scroll up.

export function Spinner({ className = "" }: { className?: string }) {
  return <span aria-label="Running" className={`inline-block h-2.5 w-2.5 shrink-0 animate-spin rounded-full border-[1.5px] border-current border-t-transparent ${className}`} />;
}

const subKey = (row: Row) => row.event.subagent?.id ?? row.event.subagent?.description ?? "";
const bySubagent = (row: Row) => Boolean(row.event.subagent) && row.category !== "agent";

export function Timeline({ rows, selected, onSelect, now, tabTitle }: {
  rows: Row[];
  selected?: number;
  onSelect: (seq: number) => void;
  now: number;
  /** Set when the timeline mixes tabs, to name each row's tab. */
  tabTitle?: (termId: string) => string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const seenCount = useRef(rows.length);
  const [unseen, setUnseen] = useState(0);

  const toBottom = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
    pinned.current = true;
    seenCount.current = rows.length;
    setUnseen(0);
  };

  useLayoutEffect(() => {
    if (pinned.current) { const el = box.current; if (el) el.scrollTop = el.scrollHeight; seenCount.current = rows.length; }
    else setUnseen(Math.max(0, rows.length - seenCount.current));
  }, [rows]);
  // Rows can grow after layout (a bubble wraps); keep the pin honest on resize.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (pinned.current) el.scrollTop = el.scrollHeight; });
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    pinned.current = atBottom;
    if (atBottom) { seenCount.current = rows.length; setUnseen(0); }
  };

  let lastSub = "";
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={box} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <div className="flex flex-col gap-px">
          {rows.map((row) => {
            const sub = bySubagent(row) ? subKey(row) : "";
            const pill = sub && sub !== lastSub ? row.event.subagent : undefined;
            lastSub = sub;
            return (
              <Fragment key={row.seq}>
                {pill && (
                  <div className="ml-3 mt-1.5 flex items-center gap-1.5 self-start rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10.5px] text-accent">
                    <Icon name="sparkle" size={10} />
                    <span className="max-w-[320px] truncate">{pill.description ?? pill.type ?? "Subagent"}</span>
                    {pill.type && pill.description && <span className="text-accent/60">{pill.type}</span>}
                  </div>
                )}
                <TimelineRow row={row} indent={Boolean(sub)} selected={row.seq === selected} onSelect={onSelect} now={now} tab={tabTitle && row.event.termId ? tabTitle(row.event.termId) : undefined} />
              </Fragment>
            );
          })}
        </div>
      </div>
      {unseen > 0 && (
        <button onClick={toBottom} className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-edge3 bg-card2 px-3 py-1 text-[11px] text-ink shadow-[0_6px_20px_#0008] hover:border-accent">
          <Icon name="chevronDown" size={11} /> {unseen} new
        </button>
      )}
    </div>
  );
}

function TimelineRow({ row, indent, selected, onSelect, now, tab }: { row: Row; indent: boolean; selected: boolean; onSelect: (seq: number) => void; now: number; tab?: string }) {
  const { event } = row;
  const common = { "data-activity-row": "", "data-seq": row.seq, onClick: () => onSelect(row.seq) };
  const time = <span className="shrink-0 text-[10px] tabular-nums text-dim" title={clock(row.at)}>{ago(row.at, now)}</span>;
  const tabTag = tab && <span className="max-w-[110px] shrink-0 truncate rounded bg-card2 px-1.5 text-[10px] text-mut" title={tab}>{tab}</span>;

  if (event.kind === "prompt") {
    return (
      <div {...common} className={`my-1.5 cursor-pointer rounded-lg border px-3 py-2 ${selected ? "border-accent/60 bg-accent/10" : "border-edge2 bg-card hover:border-edge3"}`}>
        <div className="mb-0.5 flex items-center gap-1.5 text-[10px] text-dim">
          <Icon name="comment" size={10} className="text-accent" /> You {tabTag} <span className="ml-auto" />{time}
        </div>
        <div className="line-clamp-4 whitespace-pre-wrap break-words text-[12px] text-ink">{event.title}</div>
      </div>
    );
  }
  if (event.kind === "stop") {
    return (
      <div {...common} className="my-1 flex cursor-pointer items-center gap-2 px-1 text-[10px] text-dim">
        <span className="h-px flex-1 bg-edge2" /> turn ended {tabTag} · {ago(row.at, now)} <span className="h-px flex-1 bg-edge2" />
      </div>
    );
  }
  if (event.kind !== "tool") {
    return (
      <div {...common} className="flex cursor-pointer items-center gap-2 px-2 py-0.5 text-[11px] text-dim">
        <Icon name={event.kind === "end" ? "minus" : event.kind === "start" ? "play" : "dot"} size={10} />
        <span className="min-w-0 flex-1 truncate">{event.title}</span>{tabTag}{time}
      </div>
    );
  }

  const style = styleOf(row.category, event.failed);
  const path = event.file ? shortPath(event.file) : "";
  return (
    <div {...common} title={event.title}
      className={`group flex cursor-pointer items-center gap-2 rounded-md py-1 pr-2 ${indent ? "ml-5 border-l border-accent/25 pl-2.5" : "pl-1.5"} ${selected ? "bg-card2 ring-1 ring-edge3" : event.failed ? "bg-red/5 hover:bg-red/10" : "hover:bg-card"}`}>
      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded ${style.chip}`}><Icon name={style.icon} size={11} /></span>
      <span className={`min-w-0 truncate text-[12px] ${event.failed ? "text-red" : "text-soft"}`}>{event.title}</span>
      {path && !event.title.includes(path) && <span className="min-w-0 shrink truncate text-[11px] text-dim">{path}</span>}
      <span className="ml-auto" />
      {tabTag}
      {row.running && <Spinner className={style.text} />}
      {event.failed && <span className="shrink-0 rounded bg-red/15 px-1 text-[10px] text-red">failed</span>}
      {time}
    </div>
  );
}

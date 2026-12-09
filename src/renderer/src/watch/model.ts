import type { ActivityEvent, ToolCategory } from "../../../shared/activity.js";
import { toolCategory } from "../../../shared/activity.js";
import type { IconName } from "../board/icons.js";

// Turns the raw event stream into what the view draws: one row per tool call
// (its pre and post events folded together), plus the lookups the sub-views
// share (latest edit, files touched, todo lists).

export interface Row {
  /** The first event's seq: stable while the call runs and after it ends. */
  seq: number;
  at: number;
  /** The call as far as it is known: the post event's fields over the pre's. */
  event: ActivityEvent;
  category: ToolCategory;
  /** Started, not finished, and its turn has not ended either. */
  running: boolean;
}

function fold(pre: ActivityEvent, post: ActivityEvent): ActivityEvent {
  const out: ActivityEvent = { ...pre };
  for (const [key, value] of Object.entries(post)) if (value !== undefined) (out as unknown as Record<string, unknown>)[key] = value;
  out.seq = pre.seq;
  out.at = pre.at;
  return out;
}

export function categoryOf(event: ActivityEvent): ToolCategory {
  return event.category ?? toolCategory(event.tool);
}

export function buildRows(events: ActivityEvent[]): Row[] {
  const rows: Row[] = [];
  const byUse = new Map<string, number>();
  // The last turn end seen per tab, to stop spinners for calls that never finished.
  const lastStop = new Map<string, number>();
  for (const event of events) {
    if (event.kind === "stop" || event.kind === "end") lastStop.set(event.termId ?? "", event.seq);
    const id = event.kind === "tool" ? event.toolUseId : undefined;
    const index = id ? byUse.get(id) : undefined;
    if (index !== undefined) {
      const row = rows[index];
      row.event = fold(row.event, event);
      row.category = categoryOf(row.event);
      if (event.phase !== "pre") row.running = false;
      continue;
    }
    if (id) byUse.set(id, rows.length);
    rows.push({ seq: event.seq, at: event.at, event, category: categoryOf(event), running: event.kind === "tool" && event.phase === "pre" });
  }
  for (const row of rows) if (row.running && (lastStop.get(row.event.termId ?? "") ?? -1) > row.seq) row.running = false;
  return rows;
}

export const isEdit = (row: Row) => (row.category === "edit" || row.category === "write") && Boolean(row.event.diffs?.length);

export const latestEdit = (rows: Row[]) => { for (let i = rows.length - 1; i >= 0; i--) if (isEdit(rows[i])) return rows[i]; return undefined; };

export interface CategoryStyle { icon: IconName; text: string; chip: string; label: string }

const STYLES: Record<ToolCategory, CategoryStyle> = {
  read: { icon: "file", text: "text-blue", chip: "bg-blue/10 text-blue", label: "Read" },
  edit: { icon: "pencil", text: "text-green", chip: "bg-green/10 text-green", label: "Edit" },
  write: { icon: "plus", text: "text-green", chip: "bg-green/10 text-green", label: "Write" },
  run: { icon: "terminal", text: "text-orange", chip: "bg-orange/10 text-orange", label: "Run" },
  search: { icon: "search", text: "text-soft", chip: "bg-soft/10 text-soft", label: "Search" },
  web: { icon: "link", text: "text-blue", chip: "bg-blue/10 text-blue", label: "Web" },
  agent: { icon: "sparkle", text: "text-accent", chip: "bg-accent/10 text-accent", label: "Agent" },
  todo: { icon: "checkSquare", text: "text-accent", chip: "bg-accent/10 text-accent", label: "Todos" },
  ask: { icon: "comment", text: "text-orange", chip: "bg-orange/10 text-orange", label: "Ask" },
  mcp: { icon: "layers", text: "text-soft", chip: "bg-soft/10 text-soft", label: "MCP" },
  other: { icon: "dots", text: "text-mut", chip: "bg-card2 text-mut", label: "Tool" },
};
const FAILED: CategoryStyle = { icon: "x", text: "text-red", chip: "bg-red/10 text-red", label: "Failed" };

export const styleOf = (category: ToolCategory, failed?: boolean): CategoryStyle => (failed ? { ...STYLES[category], text: FAILED.text, chip: FAILED.chip } : STYLES[category]);

export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 10) return "now";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

export const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function splitPath(file: string): { dir: string; name: string } {
  const i = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  return i < 0 ? { dir: "", name: file } : { dir: file.slice(0, i), name: file.slice(i + 1) };
}

/** The leading folder every path shares, so lists can drop it. */
export function commonDir(files: string[]): string {
  if (!files.length) return "";
  const split = files.map((f) => splitPath(f).dir.split(/[\\/]/));
  const first = split[0];
  let n = first.length;
  for (const parts of split) { let i = 0; while (i < n && parts[i] === first[i]) i++; n = i; }
  return first.slice(0, n).join("/");
}

export function copy(text: string) { void navigator.clipboard?.writeText(text).catch(() => undefined); }

import type { ActivityEvent } from "../../../shared/activity.js";
import { Icon } from "../board/icons.js";
import { CodeLines, DiffView, PathHeader } from "./DiffView.js";
import { Spinner } from "./Timeline.js";
import { useFileText } from "./useActivity.js";
import { ago, clock, styleOf, type Row } from "./model.js";

// The right half of Live: whatever the selected row is about, shown in full.
// An edit as its diff, a command with its output, a read as the file, a todo
// list as ticks; anything else as its title and reply.

export function FocusPane({ row, now, fallbackNote }: { row?: Row; now: number; fallbackNote?: string }) {
  if (!row) {
    return (
      <Empty icon="pencil" title="Nothing to focus on yet">
        Click a row in the timeline to see it in full. The latest edit shows here on its own.
      </Empty>
    );
  }
  const { event } = row;
  const style = styleOf(row.category, event.failed);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2 px-1">
        <span className={`flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] ${event.kind === "prompt" ? "bg-accent/10 text-accent" : style.chip}`}>
          <Icon name={event.kind === "prompt" ? "comment" : style.icon} size={10} />
          {event.kind === "prompt" ? "Prompt" : event.kind === "stop" ? "Turn ended" : event.tool ?? style.label}
        </span>
        {fallbackNote && <span className="shrink-0 text-[10.5px] text-dim">{fallbackNote}</span>}
        <span className="min-w-0 flex-1" />
        {row.running && <span className={`flex items-center gap-1 text-[11px] ${style.text}`}><Spinner /> running</span>}
        {event.failed && <span className="rounded bg-red/15 px-1.5 text-[10.5px] text-red">failed</span>}
        <span className="shrink-0 text-[10.5px] text-dim" title={clock(row.at)}>{ago(row.at, now)}</span>
      </div>
      <FocusBody row={row} />
    </div>
  );
}

function FocusBody({ row }: { row: Row }) {
  const { event } = row;
  if (event.kind === "prompt") return <Card><div className="whitespace-pre-wrap break-words p-3 text-[12.5px] leading-relaxed text-ink">{event.title}</div></Card>;
  if (event.diffs?.length) return <DiffView diffs={event.diffs} file={event.file} />;
  if (event.todos?.length) return <Card><TodoList todos={event.todos} /></Card>;
  if (row.category === "run") return <RunBlock event={event} running={row.running} />;
  if (row.category === "read" && event.file) return <FileText file={event.file} refresh={row.seq} />;
  return (
    <Card>
      <div className="border-b border-edge px-3 py-2 text-[12px] text-soft">{event.title}</div>
      {event.subagent?.description && <div className="px-3 pt-2 text-[11px] text-accent">Subagent: {event.subagent.description}{event.subagent.type ? ` (${event.subagent.type})` : ""}</div>}
      {event.output ? <Output text={event.output} failed={event.failed} /> : <div className="px-3 py-2 text-[11px] text-dim">{row.running ? "Waiting for the result." : "No output recorded."}</div>}
    </Card>
  );
}

export function Card({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col overflow-auto rounded-lg border border-edge2 bg-bg">{children}</div>;
}

function Output({ text, failed }: { text: string; failed?: boolean }) {
  return <pre className={`whitespace-pre-wrap break-all px-3 py-2 font-mono text-[11.5px] leading-[18px] ${failed ? "text-red/90" : "text-body"}`}>{text}</pre>;
}

function RunBlock({ event, running }: { event: ActivityEvent; running: boolean }) {
  return (
    <Card>
      <div className="flex items-start gap-2 border-b border-edge bg-panel px-3 py-2 font-mono text-[12px]">
        <span className="select-none text-orange">$</span>
        <span className="whitespace-pre-wrap break-all text-ink">{event.title}</span>
      </div>
      {event.output ? <Output text={event.output} failed={event.failed} />
        : <div className="flex items-center gap-2 px-3 py-2 text-[11px] text-dim">{running ? <><Spinner className="text-orange" /> Running</> : "No output."}</div>}
    </Card>
  );
}

export function FileText({ file, refresh, max = 400 }: { file: string; refresh?: unknown; max?: number }) {
  const result = useFileText(file, refresh);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-edge2 bg-bg">
      <PathHeader file={file} />
      <div className="min-h-0 flex-1 overflow-auto">
        {!result ? <div className="flex items-center gap-2 px-3 py-2 text-[11px] text-dim"><Spinner /> Reading</div>
          : result.ok ? <CodeLines text={result.text} max={max} />
            : <div className="px-3 py-2 text-[11px] text-orange">Could not read the file: {result.error}</div>}
      </div>
    </div>
  );
}

export function TodoList({ todos }: { todos: { content: string; status: string }[] }) {
  const done = todos.filter((t) => t.status === "completed").length;
  return (
    <div className="p-2">
      <div className="mb-1.5 flex items-center gap-2 px-1 text-[10.5px] text-dim">
        <span>{done} of {todos.length} done</span>
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-card2"><span className="block h-full rounded-full bg-accent/70" style={{ width: `${todos.length ? (done / todos.length) * 100 : 0}%` }} /></span>
      </div>
      <ul className="flex flex-col gap-px">
        {todos.map((todo, i) => (
          <li key={i} className={`flex items-start gap-2 rounded px-1.5 py-1 text-[12px] ${todo.status === "in_progress" ? "bg-accent/10" : ""}`}>
            {todo.status === "completed" ? <Icon name="checkSquare" size={13} className="mt-px text-green" />
              : todo.status === "in_progress" ? <span className="mt-[3px] inline-block h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-accent" />
                : <Icon name="circle" size={13} className="mt-px text-dim" />}
            <span className={todo.status === "completed" ? "text-dim line-through decoration-dim/60" : todo.status === "in_progress" ? "text-ink" : "text-soft"}>{todo.content}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <span className="flex h-9 w-9 items-center justify-center rounded-full border border-edge2 bg-card text-dim"><Icon name={icon} size={15} /></span>
      <div className="text-[12.5px] text-soft">{title}</div>
      {children && <div className="max-w-[340px] text-[11.5px] leading-relaxed text-dim">{children}</div>}
    </div>
  );
}

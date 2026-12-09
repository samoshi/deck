import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "../board/icons.js";
import { AgentsView } from "./AgentsView.js";
import { CodeView } from "./CodeView.js";
import { Empty, FocusPane } from "./FocusPane.js";
import { FilesView } from "./FilesView.js";
import { Timeline } from "./Timeline.js";
import { TodosView } from "./TodosView.js";
import { buildRows, latestEdit } from "./model.js";
import { useActivity, useNow } from "./useActivity.js";

// The Claude view: what the Claude sessions are doing, drawn rather than
// scrolled past in a terminal. Live is the timeline beside the call in focus;
// Code, Files, Agents and Todos each answer one question about the same events.

export interface ClaudeViewProps {
  /** The tab in front; the view follows it unless the person unpins. */
  focusTermId: string | null;
  onFocusTerm: (termId: string) => void;
  tabTitle: (termId: string) => string;
  /** Opens the view in a window of its own; left out inside that window. */
  onPopOut?: () => void;
}

type Sub = "Live" | "Code" | "Files" | "Agents" | "Todos";
const SUBS: { id: Sub; icon: IconName }[] = [
  { id: "Live", icon: "play" },
  { id: "Code", icon: "pencil" },
  { id: "Files", icon: "folder" },
  { id: "Agents", icon: "sparkle" },
  { id: "Todos", icon: "checkSquare" },
];
const WIDE = 900;

export function ClaudeView({ focusTermId, onFocusTerm, tabTitle, onPopOut }: ClaudeViewProps) {
  const [sub, setSub] = useState<Sub>(() => (localStorage.getItem("deck.claudeView.sub") as Sub | null) ?? "Live");
  const [follow, setFollow] = useState(() => localStorage.getItem("deck.claudeView.follow") !== "off");
  const [picked, setPicked] = useState<string | null>(null);
  const scope = follow ? focusTermId : picked;
  const { events, tree, ready, available } = useActivity(scope);
  const rows = useMemo(() => buildRows(events), [events]);
  const now = useNow();
  const [selected, setSelected] = useState<number | undefined>();
  useEffect(() => setSelected(undefined), [scope]);

  const root = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= WIDE));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const title = (termId: string) => tabTitle(termId) || tree.find((n) => n.termId === termId)?.title || `Tab ${termId}`;
  const working = tree.some((n) => n.status === "working");
  const choose = (next: Sub) => { localStorage.setItem("deck.claudeView.sub", next); setSub(next); };
  const setFollowing = (on: boolean) => { localStorage.setItem("deck.claudeView.follow", on ? "on" : "off"); if (!on) setPicked(focusTermId); setFollow(on); };

  const selectedRow = rows.find((r) => r.seq === selected);
  const fallback = latestEdit(rows) ?? [...rows].reverse().find((r) => r.event.kind === "tool");
  const focusRow = selectedRow ?? fallback;
  const empty = ready && rows.length === 0;

  const tabs = useMemo(() => {
    const ids = tree.map((n) => n.termId);
    if (focusTermId && !ids.includes(focusTermId)) ids.unshift(focusTermId);
    if (picked && !ids.includes(picked)) ids.unshift(picked);
    return ids;
  }, [tree, focusTermId, picked]);

  return (
    <section ref={root} aria-label="Claude view" className="flex h-full min-h-0 w-full min-w-0 flex-col bg-panel font-sans text-body">
      <header className="flex min-w-0 shrink-0 items-center gap-2 border-b border-edge px-3 py-1.5">
        <span className="relative flex h-2 w-2 shrink-0" title={working ? "An agent is working" : "No agent is working"}>
          {working && <span className="absolute inset-0 animate-ping rounded-full bg-accent/60" />}
          <span className={`relative h-2 w-2 rounded-full ${working ? "bg-accent" : "bg-edge3"}`} />
        </span>
        <span className="shrink-0 text-[12px] font-bold text-ink">Claude</span>

        <div className="flex min-w-0 items-center gap-1 rounded-md border border-edge2 bg-card px-1 py-0.5">
          {follow ? (
            <span className="max-w-[220px] truncate px-1 text-[11.5px] text-soft" title="Following the focused tab">{scope ? title(scope) : "All tabs"}</span>
          ) : (
            <select aria-label="Scope" value={picked ?? ""} onChange={(e) => setPicked(e.target.value || null)}
              className="max-w-[220px] truncate bg-transparent px-0.5 text-[11.5px] text-soft outline-none">
              <option value="" className="bg-card">All tabs</option>
              {tabs.map((id) => <option key={id} value={id} className="bg-card">{title(id)}</option>)}
            </select>
          )}
          <button onClick={() => setFollowing(!follow)} aria-pressed={follow} aria-label="Follow focused tab"
            title={follow ? "Following the focused tab; click to pick a scope" : "Follow the focused tab"}
            className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] ${follow ? "bg-accent/15 text-accent" : "text-dim hover:text-soft"}`}>
            <Icon name="link" size={10} /> Follow
          </button>
        </div>

        <div role="tablist" aria-label="Claude view sections" className="ml-auto flex shrink-0 items-center gap-0.5 rounded-md border border-edge2 bg-card p-0.5">
          {SUBS.map(({ id, icon }) => (
            <button key={id} role="tab" aria-label={id} aria-selected={sub === id} onClick={() => choose(id)} title={id}
              className={`flex items-center gap-1.5 rounded px-2 py-0.5 text-[11.5px] ${sub === id ? "bg-card2 text-ink" : "text-dim hover:text-soft"}`}>
              <Icon name={icon} size={11} className={sub === id ? "text-accent" : ""} />
              {wide && id}
            </button>
          ))}
        </div>
        {onPopOut && <button onClick={onPopOut} aria-label="Pop out the Claude view" title="Open in its own window (a second screen, say)" className="shrink-0 rounded p-1 text-dim hover:text-ink"><Icon name="popout" size={13} /></button>}
      </header>

      <div role="tabpanel" aria-label={sub} className="flex min-h-0 flex-1 flex-col">
        {sub === "Agents" ? <AgentsView tree={tree} focusTermId={focusTermId} onFocusTerm={onFocusTerm} tabTitle={title} now={now} />
          : !ready ? <Empty icon="clock" title="Loading activity" />
            : empty ? (
              <Empty icon="terminal" title={scope ? `Nothing from ${title(scope)} yet` : "No Claude activity yet"}>
                Start a Claude tab; its tool calls show up here as they happen.
                {!available && <span className="mt-1 block text-[10.5px]">(Activity recording is not connected in this build.)</span>}
              </Empty>
            )
              : sub === "Live" ? (
                <div className={`flex min-h-0 flex-1 ${wide ? "flex-row" : "flex-col"}`}>
                  <div className={`flex min-h-0 min-w-0 flex-col ${wide ? "w-[44%] max-w-[560px] shrink-0 border-r border-edge" : "h-[50%] border-b border-edge"}`}>
                    <Timeline rows={rows} selected={focusRow?.seq} onSelect={setSelected} now={now} tabTitle={scope === null ? title : undefined} />
                  </div>
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col p-3">
                    <FocusPane row={focusRow} now={now} fallbackNote={!selectedRow && focusRow ? (focusRow === latestEdit(rows) ? "latest edit" : "latest call") : undefined} />
                  </div>
                </div>
              )
                : sub === "Code" ? <CodeView rows={rows} selected={selected} onSelect={setSelected} now={now} />
                  : sub === "Files" ? <FilesView rows={rows} now={now} wide={wide} />
                    : <TodosView rows={rows} tabTitle={title} now={now} />}
      </div>
    </section>
  );
}

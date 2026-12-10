import mermaid from "mermaid";
import { defaultKeybinds, formatChord } from "../../../shared/keybinds.js";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { CanvasFrame } from "../../../main/canvas.js";
import type { Board, BoardItem } from "../../../main/canvasBoard.js";
import { BoardView } from "./BoardView.js";
import { withLinksOut } from "../../../shared/pageLinks.js";
import { Icon } from "../board/icons.js";
import { useExtensions } from "../extensions/ExtensionProvider.js";

// Side panel next to the terminal pane. With a board (see board.ts) the
// panel is a work view: the person's tasks, the agent's plan and findings,
// and the drawings the agent attached as tabs behind it. The work view is
// home: a new attachment gets a dot and never takes the view from the person.
// Without a board the panel is what it always was: one tab per posted title,
// showing the tab touched last until the person picks one. ← → move between
// tabs.

const touched = (frame: CanvasFrame) => frame.updatedAt ?? frame.createdAt;
const WORK = "work";

const STALE_AFTER = 24 * 60 * 60 * 1000;
const isStale = (frame: CanvasFrame) => !frame.pinned && Date.now() - Math.max(touched(frame), frame.viewedAt ?? 0) >= STALE_AFTER;

export interface CanvasPanelProps {
  termId?: string;
  frames: CanvasFrame[];
  board: Board;
  userItems: BoardItem[];
  /** The user's items from other managers' teams, folded away by default. */
  otherItems?: BoardItem[];
  /** The manager whose team this tab is in, for the fold's label. */
  teamName?: string;
  tabName: (termId: string) => string | undefined;
  onJump: (termId: string) => void;
  onClose: () => void;
}

export function CanvasPanel({ termId, frames, board, userItems: teamItems, otherItems = [], teamName, tabName, onJump, onClose }: CanvasPanelProps) {
  const [picked, setPicked] = useState<string>();
  const [showOthers, setShowOthers] = useState(false);
  const othersOpen = otherItems.filter((item) => !item.parent && item.status !== "done").length;
  const userItems = showOthers ? [...teamItems, ...otherItems] : teamItems;
  const [seen, setSeen] = useState<Record<string, number>>({});
  const host = useRef<HTMLDivElement>(null);
  const hasBoard = board.items.some((item) => item.status !== "dropped") || userItems.length > 0 || othersOpen > 0 || Boolean(board.now || board.waiting);
  const latest = frames.reduce<CanvasFrame | undefined>((best, frame) => (!best || touched(frame) > touched(best) ? frame : best), undefined);
  const pickedFrame = frames.find((frame) => frame.id === picked);
  const showWork = hasBoard && (picked === WORK || !pickedFrame);
  const frame = showWork ? undefined : pickedFrame ?? latest;
  const views = [...(hasBoard ? [WORK] : []), ...frames.map((frame) => frame.id)];
  const shown = views.indexOf(showWork ? WORK : frame?.id ?? "");

  // Without a board, a post or an update is the agent asking for a look and
  // wins over a pick. With one, it only marks the tab as new.
  const lastTouch = useRef(0);
  useEffect(() => {
    const now = latest ? touched(latest) : 0;
    if (now > lastTouch.current && !hasBoard) setPicked(undefined);
    lastTouch.current = now;
  }, [latest?.id, latest ? touched(latest) : 0, hasBoard]);
  useEffect(() => { setPicked(undefined); setSeen({}); }, [termId]);
  useEffect(() => { if (frame) setSeen((seen) => (seen[frame.id] === touched(frame) ? seen : { ...seen, [frame.id]: touched(frame) })); }, [frame?.id, frame ? touched(frame) : 0]);
  // Looking at a tab keeps it from going stale.
  useEffect(() => { if (termId && frame) void window.deck.canvas.viewed(termId, frame.id); }, [termId, frame?.id]);
  const isNew = (tab: CanvasFrame) => hasBoard && seen[tab.id] !== touched(tab);

  const step = (by: number) => {
    const next = views[Math.min(views.length - 1, Math.max(0, shown + by))];
    if (next) setPicked(next);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!host.current?.contains(document.activeElement)) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "ArrowLeft") { event.preventDefault(); step(-1); }
      if (event.key === "ArrowRight") { event.preventDefault(); step(1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const tabClass = (active: boolean) => `group flex shrink-0 items-center gap-1 rounded px-2 py-0.5 ${active ? "bg-card2 text-soft" : "text-mut hover:text-soft"}`;
  return (
    <div ref={host} tabIndex={-1} className="flex w-[560px] shrink-0 flex-col border-l border-edge outline-none">
      <div className="flex items-center gap-2 border-b border-edge px-3 py-2 font-sans">
        <span className="text-xs font-bold text-ink">canvas</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-mut">{showWork ? board.title ?? "" : frame?.title ?? ""}</span>
        {termId && (frames.length > 0 || hasBoard) && <button onClick={() => void window.deck.canvas.clear(termId)} title="Clear the canvas: this tab's board and every attachment" className="text-[10px] text-dim hover:text-ink">clear</button>}
        <button onClick={onClose} title={`Close (${formatChord(defaultKeybinds.canvas)})`} className="text-dim hover:text-ink">×</button>
      </div>
      {views.length > 1 && (
        <div role="tablist" aria-label="Canvas tabs" className="flex shrink-0 gap-1 overflow-x-auto border-b border-edge px-2 py-1.5 font-sans text-[11px]">
          {hasBoard && (
            <div className={tabClass(showWork)}>
              <button role="tab" aria-selected={showWork} onClick={() => setPicked(WORK)}>Work</button>
            </div>
          )}
          {frames.map((tab) => (
            <div key={tab.id} className={`${tabClass(!showWork && tab.id === frame?.id)} ${isStale(tab) ? "opacity-50" : ""}`}>
              {termId && <button onClick={() => void window.deck.canvas.pin(termId, tab.id, !tab.pinned)} title={tab.pinned ? "Unpin" : "Pin: keep it, however old"} aria-label={`${tab.pinned ? "Unpin" : "Pin"} ${tab.title}`} className={tab.pinned ? "text-accent" : "text-dim opacity-0 hover:text-ink group-hover:opacity-100"}>{tab.pinned ? "●" : "○"}</button>}
              <button role="tab" aria-selected={!showWork && tab.id === frame?.id} onClick={() => setPicked(tab.id)} className="max-w-[180px] truncate" title={isStale(tab) ? `${tab.title} (not used for a day)` : tab.title}>{tab.title}</button>
              {isNew(tab) && <span aria-label="new" className="h-[5px] w-[5px] rounded-full bg-accent" />}
              {termId && <button onClick={() => void window.deck.canvas.remove(termId, tab.id)} title={`Close ${tab.title}`} aria-label={`Close ${tab.title}`} className="text-dim opacity-0 hover:text-ink group-hover:opacity-100">×</button>}
            </div>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {!frame && !showWork && (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center font-sans text-[11px] text-dim">
            <Icon name="canvas" size={22} />
            <div>Nothing here yet.</div>
            <div>Claude puts its plan, your tasks and its drawings here while it works with you.</div>
          </div>
        )}
        {showWork && othersOpen > 0 && (
          <button onClick={() => setShowOthers(!showOthers)} aria-label={showOthers ? "Hide other teams" : "Show other teams"}
            className="flex w-full items-center justify-between border-b border-edge px-4 py-1.5 text-left font-sans text-[11px] text-mut hover:text-soft">
            <span>{teamName ? <>Showing <span className="text-soft">{teamName}</span>'s list</> : "Showing tabs without a manager"}</span>
            <span>{showOthers ? "Hide" : `${othersOpen} more from other teams`}</span>
          </button>
        )}
        {showWork && <BoardView board={board} userItems={userItems} frames={frames} termId={termId} onOpenFrame={setPicked} tabName={tabName} onJump={onJump} />}
        {frame && <Frame key={frame.id} frame={frame} termId={termId} />}
      </div>
    </div>
  );
}

function Frame({ frame, termId }: { frame: CanvasFrame; termId?: string }) {
  const { theme } = useExtensions();
  if (frame.format === "mermaid") return <MermaidFrame source={frame.content} dark={theme.appearance === "dark"} />;
  if (frame.format === "svg") return (
    <div className="p-3">
      <img alt={frame.alt ?? frame.title} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(frame.content)}`} className="h-auto w-full rounded-md bg-card" />
    </div>
  );
  // A page the agent wrote runs in a sandbox: scripts yes, nothing of deck's.
  // Its links open as popups, which main hands to the default browser.
  if (frame.format === "html") return <iframe title={frame.title} sandbox="allow-scripts allow-popups" srcDoc={withLinksOut(frame.content)} className="h-full min-h-[480px] w-full border-0 bg-white" />;
  if (frame.format === "markdown") return <div className="px-4 py-2"><CanvasMarkdown frame={frame} termId={termId} /></div>;
  // A link opens in the browser; most sites refuse to be framed anyway.
  if (frame.format === "link") return (
    <div className="flex flex-col gap-2 p-4 font-sans text-[12px]">
      <a href={frame.content} onClick={(event) => { event.preventDefault(); window.open(frame.content); }} className="break-all text-accent underline">{frame.content} ↗</a>
      {frame.alt && <div className="text-mut">{frame.alt}</div>}
    </div>
  );
  return <pre className={`overflow-auto px-4 py-3 font-mono text-[12px] leading-[1.35] text-body ${frame.format === "ascii" ? "whitespace-pre" : "whitespace-pre-wrap"}`}>{frame.content}</pre>;
}

// Markdown with live task lists: ticking a `- [ ]` item rewrites that line of
// the frame, so the agent reads the person's ticks back through the canvas.
// The generated checkbox carries no source position but its list item does,
// so the item hears the change. No raw HTML here: that parser would drop the
// positions, and nothing the agent posts needs it.
function CanvasMarkdown({ frame, termId }: { frame: CanvasFrame; termId?: string }) {
  return (
    <div className="md font-sans text-[12px] leading-relaxed text-body [&_input[type=checkbox]]:mr-1.5 [&_input[type=checkbox]]:align-middle [&_input[type=checkbox]]:accent-[var(--color-accent)] [&_li:has(>input)]:list-none [&_li:has(>input)]:-ml-5">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => <a href={href} onClick={(event) => { event.preventDefault(); if (href) window.open(href); }}>{children}</a>,
          li: ({ node, children, className }) => {
            const line = node?.position?.start.line;
            const isTask = className?.includes("task-list-item") && line !== undefined && termId !== undefined;
            return (
              <li className={className} onChange={isTask ? (event) => { if ((event.target as HTMLInputElement).type === "checkbox") void window.deck.canvas.toggleTask(termId, frame.id, line); } : undefined}>
                {children}
              </li>
            );
          },
          input: ({ checked, type, disabled }) => type === "checkbox"
            ? <input type="checkbox" checked={Boolean(checked)} aria-label="Toggle task" onChange={() => {}} disabled={disabled && !termId} className="cursor-pointer" />
            : <input type={type} disabled />,
        }}
      >
        {frame.content}
      </ReactMarkdown>
    </div>
  );
}

let renders = 0;

function MermaidFrame({ source, dark }: { source: string; dark: boolean }) {
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    mermaid.initialize({ startOnLoad: false, theme: dark ? "dark" : "neutral", securityLevel: "strict", fontFamily: "ui-sans-serif, system-ui, sans-serif" });
    mermaid.render(`deck-canvas-${++renders}`, source)
      .then(({ svg }) => { if (!cancelled) { setSvg(svg); setError(""); } })
      .catch((err: unknown) => { if (!cancelled) { setSvg(""); setError(err instanceof Error ? err.message : String(err)); } });
    return () => { cancelled = true; };
  }, [source, dark]);
  if (error) return (
    <div className="p-4 font-sans text-[11px]">
      <div className="text-red">The diagram did not parse: {error}</div>
      <pre className="mt-3 whitespace-pre-wrap font-mono text-[11px] text-mut">{source}</pre>
    </div>
  );
  // Rendered by mermaid in strict mode, which sanitizes what the diagram's
  // labels may carry before it ever becomes markup.
  return <div className="deck-mermaid p-3 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg }} />;
}

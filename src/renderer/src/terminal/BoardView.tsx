import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { Board, BoardItem } from "../../../main/canvasBoard.js";
import type { CanvasFrame } from "../../../main/canvas.js";

// The board half of the canvas: the person's tasks and the decisions waiting
// on them first, then what the agent is doing (plan, findings), with one line
// on top for what the agent works on now and one for what it waits on. Every
// item is one line; the exact command, text or place sits in a copy row under
// it. Nothing here moves under the pointer: an update re-renders in place.

const live = (item: BoardItem) => item.status !== "dropped";
const ago = (at: number, now: number) => {
  const s = Math.max(0, Math.round((now - at) / 1000));
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86_400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86_400)}d`;
};
const letter = (index: number) => String.fromCharCode(97 + (index % 26));
const isUrl = (value: string) => /^https?:\/\//i.test(value.trim());
const open = (url: string) => window.open(url);
/** A line's words without link markup or code ticks, for one-line summaries. */
const plain = (text: string) => text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/`([^`]+)`/g, "$1");

/** Item text with its links: `[label](url)`, bare urls and `code`. */
export function RichText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)]+)|`([^`]+)`/g;
  let last = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const [whole, label, href, bare, code] = match;
    if (code !== undefined) parts.push(<code key={match.index} className="rounded bg-card2 px-1 font-mono text-[11px]">{code}</code>);
    else {
      const url = href ?? bare;
      parts.push(<a key={match.index} href={url} title={url} onClick={(event) => { event.preventDefault(); open(url); }} className="text-accent underline decoration-from-font underline-offset-2 hover:opacity-80">{label ?? whole}<span aria-hidden className="no-underline"> ↗</span></a>);
    }
    last = match.index + whole.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

const DAY = 24 * 60 * 60 * 1000;

export interface BoardViewProps {
  board: Board;
  /** The person's items of every terminal; this one's come first. */
  userItems: BoardItem[];
  frames: CanvasFrame[];
  termId?: string;
  onOpenFrame: (id: string) => void;
  tabName: (termId: string) => string | undefined;
  onJump: (termId: string) => void;
}

export function BoardView({ board, userItems, frames, termId, onOpenFrame, tabName, onJump }: BoardViewProps) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  // Re-render when a tick's undo window closes, so the row folds into Done.
  const nextGrace = Math.min(...userItems.map((item) => item.pendingUntil ?? Infinity));
  useEffect(() => {
    if (!Number.isFinite(nextGrace)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, nextGrace - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [nextGrace]);
  const [flash, setFlash] = useState<string>();
  const host = useRef<HTMLDivElement>(null);

  const items = [...board.items.filter((item) => item.owner === "agent"), ...userItems].filter(live);
  const sameTerm = (a: BoardItem, b: BoardItem) => (a.termId ?? termId) === (b.termId ?? termId);
  const byParent = (parent?: BoardItem) => items.filter((item) => (parent
    ? item.parent === parent.id && sameTerm(item, parent)
    : !item.parent || !items.some((other) => other.id === item.parent && sameTerm(other, item))));
  const top = byParent().sort((a, b) => a.order - b.order);
  const steps = top.filter((item) => item.kind === "step");
  const findings = top.filter((item) => item.kind === "finding");
  // The person's list, one group per terminal, this terminal first.
  const userTop = top.filter((item) => item.owner === "user");
  const groups = [...new Set(userTop.map((item) => item.termId ?? termId ?? ""))].sort((a, b) => Number(b === termId) - Number(a === termId));
  const allTasks = userTop.filter((item) => item.kind === "task" && (item.status !== "done" || now - item.updatedAt < DAY));
  const doneCount = allTasks.filter((item) => item.status === "done" && !(item.pendingUntil && item.pendingUntil > now)).length;

  const goTo = (ref: string) => {
    const item = items.find((other) => other.id === ref);
    if (item) {
      host.current?.querySelector(`[data-item="${CSS.escape(item.id)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      setFlash(item.id);
      setTimeout(() => setFlash((current) => (current === item.id ? undefined : current)), 1200);
      return;
    }
    const frame = frames.find((other) => other.title.trim().toLowerCase() === ref.trim().toLowerCase() || other.id === ref);
    if (frame) onOpenFrame(frame.id);
  };

  const row = { termId, flash, goTo };
  const stateDot = board.state === "working" ? "bg-green animate-pulse" : board.state === "idle" ? "bg-mut" : "bg-edge3";
  const stateWord = board.state === "working" ? "working" : board.state === "idle" ? "idle" : "session ended";

  return (
    <div ref={host} className="board pb-4 font-sans text-[12px] leading-[1.45] text-body">
      {(board.now || board.waiting || board.agentAt > 0) && (
        <div className="border-b border-edge px-3 py-2.5">
          <div className="flex items-start gap-2 text-ink">
            <span title={stateWord} className={`mt-[5px] h-[7px] w-[7px] shrink-0 rounded-full ${stateDot}`} />
            <span className="min-w-0 flex-1"><span className="text-mut">Claude: </span>{board.now ? <RichText text={board.now} /> : <span className="text-mut">{stateWord}</span>}</span>
            {board.agentAt > 0 && <span className="shrink-0 text-[10px] text-dim" title={new Date(board.agentAt).toLocaleString()}>{ago(board.agentAt, now)}</span>}
          </div>
          {board.waiting && <div className="board-waiting mt-1 pl-[15px] text-[11px] text-orange">Waiting: <RichText text={board.waiting} /></div>}
        </div>
      )}

      {groups.length > 0 && (
        <Section label="You" count={allTasks.length ? `${doneCount} of ${allTasks.length} done` : undefined}>
          {groups.map((group) => {
            const mine = userTop.filter((item) => (item.termId ?? termId) === group);
            const tasks = mine.filter((item) => item.kind === "task" && (item.status !== "done" || now - item.updatedAt < DAY));
            const settled = (item: BoardItem) => item.status === "done" && !(item.pendingUntil && item.pendingUntil > now);
            const number = (item: BoardItem) => tasks.indexOf(item) + 1;
            const other = group !== termId;
            return (
              <div key={group} className="board-group">
                {(other || groups.length > 1) && (
                  <button onClick={() => other && onJump(group)} disabled={!other} title={other ? "Go to this tab" : undefined} className={`flex w-full items-center gap-1 px-3 pb-0.5 pt-1.5 text-left text-[10px] ${other ? "text-accent hover:underline" : "text-dim"}`}>
                    {tabName(group) ?? (other ? "closed tab" : "this tab")}{other && <span aria-hidden>→</span>}
                  </button>
                )}
                {tasks.filter((item) => !settled(item)).map((item) => <TaskRow key={item.id} item={item} label={String(number(item))} kids={byParent(item)} now={now} {...row} />)}
                {tasks.some(settled) && (
                  <div className="board-done px-3 pb-1 pl-[34px] pt-0.5 text-[11px] text-dim">
                    Done: {tasks.filter(settled).map((item, index) => (
                      <Fragment key={item.id}>{index > 0 && ", "}<button onClick={() => void window.deck.canvas.tick(item.termId ?? termId!, item.id)} title="Untick" className="hover:text-soft">{number(item)} {plain(item.text) || item.action?.value}</button></Fragment>
                    ))}
                  </div>
                )}
                {mine.filter((item) => item.kind === "decision").map((item) => <DecisionCard key={item.id} item={item} {...row} />)}
              </div>
            );
          })}
        </Section>
      )}

      {steps.length > 0 && (
        <Section label="Claude" count={`plan ${steps.filter((item) => item.status === "done").length} of ${steps.length}`} edge>
          {steps.map((item) => <StepRow key={item.id} item={item} kids={byParent(item)} {...row} />)}
        </Section>
      )}

      {findings.length > 0 && (
        <Section label="Findings" count={String(findings.length)} edge={steps.length === 0}>
          {findings.map((item) => (
            <Line key={item.id} item={item} {...row}><span className="w-[14px] shrink-0 text-center text-dim">·</span></Line>
          ))}
        </Section>
      )}
    </div>
  );
}

function Section({ label, count, edge, children }: { label: string; count?: string; edge?: boolean; children: ReactNode }) {
  return (
    <section className={edge ? "mt-1 border-t border-edge" : ""}>
      <div className="flex justify-between px-3 pb-1 pt-2.5 text-[10px] uppercase tracking-[0.06em] text-dim">
        <span>{label}</span>{count && <span className="normal-case tracking-normal">{count}</span>}
      </div>
      {children}
    </section>
  );
}

interface RowProps { termId?: string; flash?: string; goTo: (ref: string) => void }

/** One item: its marker, its text with links, its action, its see chips. */
function Line({ item, termId, flash, goTo, children, depth = 0, muted, after }: RowProps & { item: BoardItem; children: ReactNode; depth?: number; muted?: boolean; after?: ReactNode }) {
  return (
    <div data-item={item.id} className={`group flex items-start gap-2 py-[3px] pr-3 transition-colors hover:bg-card ${flash === item.id ? "bg-card2" : ""}`} style={{ paddingLeft: 12 + depth * 22 }}>
      {children}
      <div className={`min-w-0 flex-1 ${muted ? "text-dim line-through" : "text-ink"}`}>
        {item.text && <RichText text={item.text} />}
        {item.see?.map((ref) => <button key={ref} onClick={() => goTo(ref)} title={`Show ${ref}`} className="ml-1.5 rounded border border-edge px-1 text-[10px] text-accent no-underline hover:border-accent">see {ref}</button>)}
        {item.action && !muted && <ActionRow action={item.action} />}
        {after}
      </div>
      {item.owner === "user" && termId && item.status !== "done" && (
        <button onClick={() => void window.deck.canvas.dismiss(item.termId ?? termId, item.id)} title="Not doing this (tells Claude)" aria-label={`Dismiss ${item.id}`} className="shrink-0 text-dim opacity-0 hover:text-ink group-hover:opacity-100">×</button>
      )}
    </div>
  );
}

function TaskRow({ item, label, kids, depth = 0, now, ...row }: RowProps & { item: BoardItem; label: string; kids: BoardItem[]; depth?: number; now: number }) {
  const done = item.status === "done";
  const pending = done && (item.pendingUntil ?? 0) > now;
  const sub = kids.filter((child) => child.kind === "task");
  const owner = item.termId ?? row.termId;
  const tick = () => owner && void window.deck.canvas.tick(owner, item.id);
  return (
    <>
      <Line item={item} depth={depth} muted={done && depth > 0} after={item.reply && owner ? <ReplyBox item={item} termId={owner} /> : undefined} {...row}>
        <span className="w-[14px] shrink-0 text-right tabular-nums text-dim">{label}</span>
        <input
          type="checkbox"
          checked={done}
          disabled={!owner}
          onChange={tick}
          aria-label={`Tick ${label} ${item.text || item.action?.value || item.id}`}
          className="mt-[3px] shrink-0 cursor-pointer accent-[var(--color-accent)]"
        />
      </Line>
      {pending && (
        <div className="board-undo flex items-center gap-2 py-0.5 pr-3 text-[11px] text-dim" style={{ paddingLeft: 56 + depth * 22 }}>
          <span>Ticked, Claude hears it in a moment.</span>
          <button onClick={tick} className="text-accent hover:underline">Undo</button>
        </div>
      )}
      {!done || pending || depth > 0 ? sub.map((child, index) => <TaskRow key={child.id} item={child} label={letter(index)} kids={[]} depth={depth + 1} now={now} {...row} />) : null}
    </>
  );
}

function StepRow({ item, kids, depth = 0, ...row }: RowProps & { item: BoardItem; kids: BoardItem[]; depth?: number }) {
  const mark = { done: ["✓", "text-green"], doing: ["●", "text-blue"], blocked: ["!", "text-orange"], open: ["○", "text-dim"], dropped: ["–", "text-dim"] }[item.status];
  return (
    <>
      <Line item={item} depth={depth} {...row}>
        <span title={item.status} className={`w-[14px] shrink-0 text-center ${mark[1]}`}>{mark[0]}</span>
      </Line>
      {kids.map((child) => <StepRow key={child.id} item={child} kids={[]} depth={depth + 1} {...row} />)}
    </>
  );
}

function DecisionCard({ item, termId, flash, goTo }: RowProps & { item: BoardItem }) {
  const [custom, setCustom] = useState("");
  const owner = item.termId ?? termId;
  const answer = (value: string) => owner && void window.deck.canvas.answer(owner, item.id, value);
  if (item.answer) return (
    <div data-item={item.id} className={`flex gap-2 px-3 py-[3px] pl-[34px] text-[11px] text-dim ${flash === item.id ? "bg-card2" : ""}`}>
      <span className="min-w-0 flex-1"><RichText text={item.text} /> <span className="text-soft">{item.answer}</span></span>
    </div>
  );
  return (
    <div data-item={item.id} className={`mx-3 my-1.5 rounded-md border border-accent/40 px-2.5 py-2 ${flash === item.id ? "bg-card2" : ""}`}>
      <div className="text-ink"><RichText text={item.text} />{item.see?.map((ref) => <button key={ref} onClick={() => goTo(ref)} className="ml-1.5 rounded border border-edge px-1 text-[10px] text-accent">see {ref}</button>)}</div>
      {item.action && <ActionRow action={item.action} />}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {(item.options ?? []).map((option, index) => (
          <button key={option} onClick={() => answer(option)} className={`rounded border px-2 py-0.5 text-[11px] ${index === 0 ? "border-accent text-accent" : "border-edge text-soft hover:border-edge3"}`}>{option}</button>
        ))}
        <input
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && custom.trim()) { answer(custom); setCustom(""); } }}
          placeholder={item.options?.length ? "or type, Enter" : "Answer, Enter"}
          aria-label={`Answer ${item.id}`}
          className="min-w-[90px] flex-1 rounded border border-edge bg-transparent px-1.5 py-0.5 text-[11px] text-ink outline-none placeholder:text-dim focus:border-accent"
        />
      </div>
    </div>
  );
}

function ActionRow({ action }: { action: NonNullable<BoardItem["action"]> }) {
  const [copied, setCopied] = useState(false);
  const link = action.type === "open" && isUrl(action.value);
  const copy = () => { void navigator.clipboard.writeText(action.value); setCopied(true); setTimeout(() => setCopied(false), 1200); };
  return (
    <div className="mt-1 flex items-start gap-1.5 rounded bg-card2 px-1.5 py-1 text-[11px]">
      <span className="mt-px shrink-0 text-[9px] uppercase tracking-wide text-dim">{action.type}</span>
      {link
        ? <a href={action.value} onClick={(event) => { event.preventDefault(); open(action.value); }} className="min-w-0 flex-1 break-all text-accent underline">{action.value} ↗</a>
        : <code className={`min-w-0 flex-1 font-mono text-body ${action.type === "paste" ? "max-h-24 overflow-auto whitespace-pre-wrap" : "break-all"}`}>{action.value}</code>}
      {!link && <button onClick={copy} className="shrink-0 text-[10px] text-accent hover:opacity-80">{copied ? "copied" : "copy"}</button>}
    </div>
  );
}

/** Where the person pastes what the agent asked back for: a screenshot (Cmd+V
 *  or a drop) or text (Enter sends). */
function ReplyBox({ item, termId }: { item: BoardItem; termId: string }) {
  const [text, setText] = useState("");
  const [more, setMore] = useState(false);
  const sent = item.replies ?? [];
  const sendImage = async (file: File) => {
    const image = new Uint8Array(await file.arrayBuffer());
    await window.deck.canvas.reply(termId, item.id, { image, ext: file.type.split("/")[1] });
  };
  const fileOf = (list?: DataTransferItemList | FileList | null) => {
    const files = !list ? [] : list instanceof FileList ? Array.from(list) : Array.from(list).map((entry) => (entry.kind === "file" ? entry.getAsFile() : null));
    return files.find((file): file is File => Boolean(file?.type.startsWith("image/")));
  };
  return (
    <div className="mt-1">
      {sent.map((reply) => (
        <div key={reply.at} className="text-[11px] text-green">Sent {reply.file ? "a screenshot" : `"${(reply.text ?? "").slice(0, 60)}"`}</div>
      ))}
      {sent.length > 0 && !more
        ? <button onClick={() => setMore(true)} className="text-[10px] text-dim hover:text-soft">send more</button>
        : (
          <textarea
            rows={1}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onPaste={(event) => { const file = fileOf(event.clipboardData.items); if (file) { event.preventDefault(); void sendImage(file); } }}
            onDrop={(event) => { const file = fileOf(event.dataTransfer.files); if (file) { event.preventDefault(); void sendImage(file); } }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && text.trim()) { event.preventDefault(); void window.deck.canvas.reply(termId, item.id, { text }); setText(""); setMore(false); }
            }}
            placeholder={item.reply === "screenshot" ? "Paste a screenshot here (⌘V)" : "Paste or type, Enter sends"}
            aria-label={`Reply to ${item.id}`}
            className="block w-full resize-none rounded border border-dashed border-edge3 bg-transparent px-2 py-1 text-[11px] text-ink outline-none placeholder:text-center placeholder:text-dim focus:border-accent"
          />
        )}
    </div>
  );
}

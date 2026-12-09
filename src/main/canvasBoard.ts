import { kvGet, kvSet } from "./db.js";

// The board: one piece of work shared by the agent and the person, kept per
// terminal next to the canvas attachments. It is a list of typed items with
// stable ids, never one markdown blob, so a repost merges by id and the two
// writers own different fields: the agent owns the text, the action and the
// order; the person owns a task's tick, a decision's answer and the replies.
// Whatever the person does lands in an ordered event log the agent blocks
// on (`canvas wait`) or reads on its next prompt (the inbox hook), so it
// never has to poll.
//
// The person's items (tasks, decisions) live on one list shared by every
// terminal, each tagged with the terminal that owns it: the person has one
// to-do list however many agents hand them work, and it survives an agent
// handing over to a fresh session. The agent's own items (plan, findings)
// and the now / waiting lines stay with their terminal.

export const ITEM_KINDS = ["task", "step", "decision", "finding"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const ITEM_STATUSES = ["open", "doing", "done", "blocked", "dropped"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export const ACTION_TYPES = ["run", "paste", "open"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export type Owner = "user" | "agent";

export interface ItemReply { text?: string; file?: string; at: number }

export interface BoardItem {
  id: string;
  /** The terminal whose agent owns the item; set on the person's items. */
  termId?: string;
  kind: ItemKind;
  owner: Owner;
  parent?: string;
  text: string;
  /** The exact thing to do: a command to run, text to paste, a place or link to open. */
  action?: { type: ActionType; value: string };
  options?: string[];
  answer?: string;
  /** Ids of related items, or titles of attachments. */
  see?: string[];
  /** What the agent wants back once the task is done. */
  reply?: "text" | "screenshot";
  replies?: ItemReply[];
  status: ItemStatus;
  order: number;
  rev: number;
  createdAt: number;
  updatedAt: number;
  updatedBy: Owner;
  /** A fresh tick waits this long before the agent hears it, so a mis-tap can be undone. */
  pendingUntil?: number;
}

export type AgentState = "working" | "idle" | "ended";

export interface Board {
  title?: string;
  now?: string;
  waiting?: string;
  items: BoardItem[];
  state: AgentState;
  updatedAt: number;
  /** Last write by the agent, for the "2m ago" next to what it says it is doing. */
  agentAt: number;
}

export interface BoardEvent {
  seq: number;
  at: number;
  type: "tick" | "untick" | "answer" | "reply" | "dismiss";
  itemId: string;
  text: string;
  value?: string;
  file?: string;
}

export const MAX_ITEMS = 80;
/** The item line. The command or text to copy has its own, larger limit. */
export const MAX_TEXT = 140;
export const MAX_ACTION = 8_000;
const MAX_EVENTS = 200;

const ownerOf = (kind: ItemKind): Owner => (kind === "task" || kind === "decision" ? "user" : "agent");

const boardKey = (termId: string) => `board:${termId}`;
const eventsKey = (termId: string) => `board-events:${termId}`;
const seenKey = (termId: string) => `board-seen:${termId}`;
const prevKey = (termId: string) => `board-prev:${termId}`;
const USER_KEY = "board-user";

const emptyBoard = (): Board => ({ items: [], state: "idle", updatedAt: 0, agentAt: 0 });

const listeners = new Set<(termId: string, board: Board) => void>();
export function onBoardChanged(cb: (termId: string, board: Board) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const userListeners = new Set<(items: BoardItem[]) => void>();
/** Fires with every person's item across terminals when any of them changes. */
export function onUserItemsChanged(cb: (items: BoardItem[]) => void): () => void {
  userListeners.add(cb);
  return () => userListeners.delete(cb);
}

const allUserItems = (): BoardItem[] => kvGet<BoardItem[]>(USER_KEY) ?? [];

/** The person's items of every terminal, oldest first. */
export const getUserItems = (): BoardItem[] => allUserItems().filter((item) => item.status !== "dropped");

/** One terminal's board: its agent's items plus the person's items it owns. */
export function getBoard(termId: string): Board {
  const own = kvGet<Board>(boardKey(termId)) ?? emptyBoard();
  return { ...own, items: [...own.items.filter((item) => item.owner === "agent"), ...allUserItems().filter((item) => item.termId === termId)] };
}

function save(termId: string, board: Board): Board {
  const agent = board.items.filter((item) => item.owner === "agent");
  const user = board.items.filter((item) => item.owner === "user").map((item) => ({ ...item, termId }));
  const before = allUserItems();
  const userChanged = JSON.stringify(before.filter((item) => item.termId === termId)) !== JSON.stringify(user);
  kvSet(boardKey(termId), { ...board, items: agent });
  if (userChanged) {
    // Keep the other terminals' items where they are and this one's in place
    // of its old ones, so the list does not reshuffle on every post.
    const at = before.findIndex((item) => item.termId === termId);
    const others = before.filter((item) => item.termId !== termId);
    const insert = at < 0 ? others.length : before.slice(0, at).filter((item) => item.termId !== termId).length;
    kvSet(USER_KEY, [...others.slice(0, insert), ...user, ...others.slice(insert)]);
  }
  const saved = getBoard(termId);
  for (const cb of listeners) cb(termId, saved);
  if (userChanged) { const items = getUserItems(); for (const cb of userListeners) cb(items); }
  return saved;
}

// ---------------------------------------------------------------- text form

/** One item as the agent describes it, before it is merged into the board. */
export interface ItemDraft {
  id: string;
  kind: ItemKind;
  parent?: string;
  text: string;
  status?: ItemStatus;
  action?: { type: ActionType; value: string };
  options?: string[];
  see?: string[];
  reply?: "text" | "screenshot";
}

export interface BoardDraft {
  title?: string;
  now?: string;
  waiting?: string;
  items: ItemDraft[];
}

const isKind = (v: string): v is ItemKind => (ITEM_KINDS as readonly string[]).includes(v);
const isStatus = (v: string): v is ItemStatus => (ITEM_STATUSES as readonly string[]).includes(v);
const isAction = (v: string): v is ActionType => (ACTION_TYPES as readonly string[]).includes(v);

const ID = /^[A-Za-z0-9][\w.-]{0,40}$/;
const slug = (text: string) => text.toLowerCase().replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "item";

// `<kind>? <id>? <status>? <action>?: text`, with the words before the colon
// in any of those slots; a line without a colon is plain text.
function parseHead(head: string): { kind?: ItemKind; id?: string; status?: ItemStatus; action?: ActionType } | undefined {
  const out: { kind?: ItemKind; id?: string; status?: ItemStatus; action?: ActionType } = {};
  for (const word of head.trim().split(/\s+/).filter(Boolean)) {
    const lower = word.toLowerCase();
    if (!out.kind && !out.id && isKind(lower)) out.kind = lower;
    else if (!out.status && isStatus(lower)) out.status = lower;
    else if (!out.action && isAction(lower)) out.action = lower;
    else if (!out.id && ID.test(word)) out.id = word;
    else return undefined;
  }
  return out;
}

/** Reads the board text the agent posts. Returns the draft, or every line it
 *  refused and why, so the agent can fix them all in one go. */
export function parseBoardText(source: string): { draft: BoardDraft } | { errors: string[] } {
  const draft: BoardDraft = { items: [] };
  const errors: string[] = [];
  // The open items by indent, so an indented line belongs to the one above it.
  const stack: { indent: number; item: ItemDraft }[] = [];
  const ids = new Set<string>();

  source.split("\n").forEach((raw, index) => {
    const lineNo = index + 1;
    if (!raw.trim() || raw.trim().startsWith("//")) return;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim().replace(/^[-*]\s+/, "");
    if (indent === 0 && line.startsWith("# ")) { draft.title = line.slice(2).trim(); return; }

    const colon = line.indexOf(":");
    const head = colon > 0 ? line.slice(0, colon) : "";
    const value = colon > 0 ? line.slice(colon + 1).trim() : line;
    const key = head.trim().toLowerCase();

    if (indent === 0 && (key === "now" || key === "waiting")) {
      draft[key] = value === "-" ? "" : value;
      return;
    }

    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1]?.item;

    // Properties of the item above.
    if (parent && (key === "see" || key === "reply" || key === "options")) {
      if (key === "see") parent.see = value.split(",").map((s) => s.trim()).filter(Boolean);
      if (key === "options") parent.options = value.split("|").map((s) => s.trim()).filter(Boolean);
      if (key === "reply") {
        const want = value.toLowerCase();
        if (want === "text" || want === "screenshot") parent.reply = want;
        else errors.push(`line ${lineNo}: reply must be text or screenshot`);
      }
      return;
    }
    if (parent && isAction(key) && !parent.action && colon > 0) {
      parent.action = { type: key, value };
      return;
    }

    const parsed = colon > 0 ? parseHead(head) : {};
    if (!parsed) { errors.push(`line ${lineNo}: cannot read "${head.trim()}" (expected: task|step|decision|finding [id] [status]: text)`); return; }
    const kind = parsed.kind ?? parent?.kind;
    if (!kind) { errors.push(`line ${lineNo}: start with task, step, decision or finding`); return; }

    let text = value;
    let action: ItemDraft["action"];
    if (parsed.action) { action = { type: parsed.action, value }; text = ""; }
    let options: string[] | undefined;
    if (kind === "decision" && text.includes("|")) {
      const [question, ...rest] = text.split("|");
      text = question.trim();
      options = rest.map((s) => s.trim()).filter(Boolean);
    }
    if (!text && !action) { errors.push(`line ${lineNo}: empty item`); return; }
    if (text.length > MAX_TEXT) { errors.push(`line ${lineNo}: ${text.length} characters, keep it under ${MAX_TEXT}; put the command or text in a run:/paste: line`); return; }
    if (action && action.value.length > MAX_ACTION) { errors.push(`line ${lineNo}: action longer than ${MAX_ACTION} characters`); return; }

    const base = `${parent ? `${parent.id}.` : ""}${slug(text || action?.value || kind)}`;
    let id = parsed.id ?? base;
    for (let n = 2; ids.has(id) && !parsed.id; n++) id = `${base}-${n}`;
    if (ids.has(id)) { errors.push(`line ${lineNo}: id ${id} is used twice`); return; }
    ids.add(id);

    const item: ItemDraft = { id, kind, text, ...(parent ? { parent: parent.id } : {}), ...(parsed.status ? { status: parsed.status } : {}), ...(action ? { action } : {}), ...(options ? { options } : {}) };
    draft.items.push(item);
    stack.push({ indent, item });
  });

  if (draft.items.length > MAX_ITEMS) errors.push(`${draft.items.length} items, keep it under ${MAX_ITEMS}`);
  return errors.length ? { errors } : { draft };
}

/** The board as text in the same form the agent posts, with what the person did. */
export function formatBoard(board: Board): string {
  const out: string[] = [];
  if (board.title) out.push(`# ${board.title}`);
  if (board.now) out.push(`now: ${board.now}`);
  if (board.waiting) out.push(`waiting: ${board.waiting}`);
  const live = board.items.filter((item) => item.status !== "dropped");
  const write = (item: BoardItem, depth: number) => {
    const pad = "  ".repeat(depth);
    const head = depth === 0 ? `${item.kind} ${item.id}` : item.id;
    const text = item.kind === "decision" && item.options?.length ? `${item.text} | ${item.options.join(" | ")}` : item.text;
    if (text || !item.action) out.push(`${pad}${head} ${item.status}: ${text}`);
    else out.push(`${pad}${head} ${item.status} ${item.action.type}: ${item.action.value}`);
    if (text && item.action) out.push(`${pad}  ${item.action.type}: ${item.action.value}`);
    if (item.see?.length) out.push(`${pad}  see: ${item.see.join(", ")}`);
    if (item.reply) out.push(`${pad}  reply: ${item.reply}`);
    if (item.answer) out.push(`${pad}  answered: ${item.answer}`);
    for (const reply of item.replies ?? []) out.push(`${pad}  replied: ${reply.file ?? JSON.stringify(reply.text)}`);
    for (const child of live.filter((other) => other.parent === item.id)) write(child, depth + 1);
  };
  for (const item of live.filter((item) => !item.parent || !live.some((other) => other.id === item.parent))) write(item, 0);
  return out.join("\n");
}

// ------------------------------------------------------------ agent writes

const sameList = (a?: string[], b?: string[]) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/** Merges a board the agent posted. Items keep their id, so the person's
 *  ticks, answers and replies survive the repost. With `replace`, items the
 *  post leaves out are dropped (hidden, not deleted), and `now` / `waiting`
 *  clear unless given: a full post says everything that is still true. */
export function postBoard(termId: string, draft: BoardDraft, { replace = true, now = Date.now() } = {}): Board {
  const board = getBoard(termId);
  const byId = new Map(board.items.map((item) => [item.id, item]));
  const posted = new Set(draft.items.map((item) => item.id));
  const items: BoardItem[] = [];

  draft.items.forEach((d, order) => {
    const prev = byId.get(d.id);
    const owner = ownerOf(d.kind);
    // The person's tick wins: an agent repost never reopens what they closed.
    const userClosed = prev?.updatedBy === "user" && (prev.status === "done" || prev.status === "dropped");
    const status: ItemStatus = userClosed && (!d.status || d.status === "open")
      ? prev.status
      : d.status ?? (prev && prev.status !== "dropped" ? prev.status : "open");
    const next: BoardItem = {
      id: d.id,
      kind: d.kind,
      owner,
      ...(d.parent ? { parent: d.parent } : {}),
      text: d.text,
      ...(d.action ? { action: d.action } : {}),
      ...(d.options ? { options: d.options } : {}),
      ...(prev?.answer ? { answer: prev.answer } : {}),
      ...(d.see ? { see: d.see } : {}),
      ...(d.reply ? { reply: d.reply } : {}),
      ...(prev?.replies ? { replies: prev.replies } : {}),
      ...(prev?.pendingUntil && status === "done" ? { pendingUntil: prev.pendingUntil } : {}),
      status,
      order,
      rev: prev?.rev ?? 0,
      createdAt: prev?.createdAt ?? now,
      updatedAt: prev?.updatedAt ?? now,
      updatedBy: prev?.updatedBy ?? "agent",
    };
    const changed = !prev || prev.text !== next.text || prev.status !== next.status || prev.kind !== next.kind || prev.parent !== next.parent
      || JSON.stringify(prev.action) !== JSON.stringify(next.action) || !sameList(prev.options, next.options) || !sameList(prev.see, next.see) || prev.reply !== next.reply;
    if (changed) { next.rev += 1; next.updatedAt = now; if (prev?.status !== next.status || !prev) next.updatedBy = "agent"; }
    items.push(next);
  });

  let order = items.length;
  for (const item of board.items) {
    if (posted.has(item.id)) continue;
    if (replace && item.status !== "dropped") items.push({ ...item, status: "dropped", order: order++, rev: item.rev + 1, updatedAt: now, updatedBy: "agent" });
    else items.push({ ...item, order: order++ });
  }

  const next: Board = {
    ...board,
    items: items.slice(-MAX_ITEMS * 2),
    title: draft.title ?? board.title,
    now: draft.now !== undefined ? draft.now || undefined : replace ? undefined : board.now,
    waiting: draft.waiting !== undefined ? draft.waiting || undefined : replace ? undefined : board.waiting,
    state: board.state === "ended" ? "working" : board.state,
    updatedAt: now,
    agentAt: now,
  };
  return save(termId, next);
}

export interface ItemPatch {
  text?: string;
  status?: ItemStatus;
  action?: { type: ActionType; value: string } | null;
  see?: string[];
  reply?: "text" | "screenshot" | null;
}

/** One field change from the agent. `ifRev` refuses the write when the item
 *  moved since the agent read it. */
export function patchItem(termId: string, id: string, patch: ItemPatch, { ifRev, now = Date.now() }: { ifRev?: number; now?: number } = {}): { board: Board } | { error: string; status: 404 | 409 | 400 } {
  const board = getBoard(termId);
  const item = board.items.find((other) => other.id === id);
  if (!item) return { error: `no item ${id}`, status: 404 };
  if (ifRev !== undefined && item.rev !== ifRev) return { error: `item ${id} is at rev ${item.rev}, not ${ifRev}`, status: 409 };
  if (patch.text !== undefined && (!patch.text.trim() || patch.text.length > MAX_TEXT)) return { error: `text must be 1 to ${MAX_TEXT} characters`, status: 400 };
  if (patch.status && !isStatus(patch.status)) return { error: `status must be one of ${ITEM_STATUSES.join(", ")}`, status: 400 };
  const next: BoardItem = { ...item, rev: item.rev + 1, updatedAt: now, updatedBy: "agent" };
  if (patch.text !== undefined) next.text = patch.text.trim();
  if (patch.status) next.status = patch.status;
  if (patch.action === null) delete next.action; else if (patch.action) next.action = patch.action;
  if (patch.reply === null) delete next.reply; else if (patch.reply) next.reply = patch.reply;
  if (patch.see) next.see = patch.see;
  return { board: save(termId, { ...board, items: board.items.map((other) => (other === item ? next : other)), updatedAt: now, agentAt: now }) };
}

/** Sets the header lines (`now`, `waiting`, `title`); an empty string clears one. */
export function patchBoard(termId: string, fields: { title?: string; now?: string; waiting?: string }, at = Date.now()): Board {
  const board = getBoard(termId);
  const next: Board = { ...board, updatedAt: at, agentAt: at };
  for (const key of ["title", "now", "waiting"] as const) {
    const value = fields[key];
    if (value === undefined) continue;
    if (value.trim()) next[key] = value.trim().slice(0, MAX_TEXT); else delete next[key];
  }
  return save(termId, next);
}

/** Removes an item and everything under it. */
export function removeItem(termId: string, id: string): Board | undefined {
  const board = getBoard(termId);
  if (!board.items.some((item) => item.id === id)) return undefined;
  const gone = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const item of board.items) if (item.parent && gone.has(item.parent) && !gone.has(item.id)) { gone.add(item.id); grew = true; }
  }
  return save(termId, { ...board, items: board.items.filter((item) => !gone.has(item.id)), updatedAt: Date.now() });
}

export function clearBoard(termId: string): Board {
  kvSet(eventsKey(termId), []);
  kvSet(seenKey(termId), 0);
  return save(termId, emptyBoard());
}

// -------------------------------------------------------------- user writes

function userChange(termId: string, id: string, change: (item: BoardItem) => { item: BoardItem; event: Omit<BoardEvent, "seq" | "at" | "itemId" | "text"> } | undefined, now = Date.now()): Board | undefined {
  const board = getBoard(termId);
  const item = board.items.find((other) => other.id === id);
  if (!item) return undefined;
  const result = change(item);
  if (!result) return undefined;
  const next = { ...result.item, rev: item.rev + 1, updatedAt: now, updatedBy: "user" as const };
  const saved = save(termId, { ...board, items: board.items.map((other) => (other === item ? next : other)), updatedAt: now });
  appendEvent(termId, { ...result.event, itemId: id, text: itemText(item) }, now);
  return saved;
}

/** How long a fresh tick waits before the agent hears it. */
export const TICK_GRACE_MS = 5_000;
const pendingTicks = new Map<string, ReturnType<typeof setTimeout>>();

/** The person ticks or unticks one of their items. A tick reaches the agent
 *  only after the grace window; unticking inside it takes the tick back
 *  without the agent ever hearing of either. */
export function tickItem(termId: string, id: string, now = Date.now()): Board | undefined {
  const board = getBoard(termId);
  const item = board.items.find((other) => other.id === id);
  if (!item) return undefined;
  const key = `${termId}\u0000${id}`;
  const write = (next: BoardItem, at: number) => save(termId, { ...board, items: board.items.map((other) => (other === item ? { ...next, rev: item.rev + 1, updatedAt: at, updatedBy: "user" as const } : other)), updatedAt: at });

  const pending = pendingTicks.get(key);
  if (pending && item.status === "done") {
    clearTimeout(pending);
    pendingTicks.delete(key);
    const { pendingUntil: _, ...rest } = item;
    return write({ ...rest, status: "open" }, now);
  }
  if (item.status === "done") {
    const { pendingUntil: _, ...rest } = item;
    const saved = write({ ...rest, status: "open" }, now);
    appendEvent(termId, { type: "untick", itemId: id, text: itemText(item) }, now);
    return saved;
  }
  const saved = write({ ...item, status: "done", pendingUntil: now + TICK_GRACE_MS }, now);
  pendingTicks.set(key, setTimeout(() => commitTick(termId, id), TICK_GRACE_MS));
  return saved;
}

function commitTick(termId: string, id: string): void {
  pendingTicks.delete(`${termId}\u0000${id}`);
  const board = getBoard(termId);
  const item = board.items.find((other) => other.id === id);
  if (!item || item.status !== "done") return;
  const { pendingUntil: _, ...rest } = item;
  const at = Date.now();
  save(termId, { ...board, items: board.items.map((other) => (other === item ? rest : other)) });
  appendEvent(termId, { type: "tick", itemId: id, text: itemText(item) }, at);
}

const itemText = (item: BoardItem) => item.text || item.action?.value.slice(0, 80) || item.id;

export function answerItem(termId: string, id: string, answer: string, now = Date.now()): Board | undefined {
  const value = answer.trim().slice(0, MAX_ACTION);
  if (!value) return undefined;
  return userChange(termId, id, (item) => ({ item: { ...item, answer: value, status: "done" }, event: { type: "answer", value } }), now);
}

export function replyItem(termId: string, id: string, reply: { text?: string; file?: string }, now = Date.now()): Board | undefined {
  const text = reply.text?.trim().slice(0, MAX_ACTION);
  if (!text && !reply.file) return undefined;
  return userChange(termId, id, (item) => ({
    item: { ...item, replies: [...(item.replies ?? []), { ...(text ? { text } : {}), ...(reply.file ? { file: reply.file } : {}), at: now }].slice(-10) },
    event: { type: "reply", ...(text ? { value: text } : {}), ...(reply.file ? { file: reply.file } : {}) },
  }), now);
}

/** The person throws an item away; the agent hears about it like a tick. */
export function dismissItem(termId: string, id: string, now = Date.now()): Board | undefined {
  return userChange(termId, id, (item) => ({ item: { ...item, status: "dropped" }, event: { type: "dismiss" } }), now);
}

// ------------------------------------------------------------------ events

const waiters = new Map<string, Set<() => void>>();

export function getEvents(termId: string, since = 0): BoardEvent[] {
  return (kvGet<BoardEvent[]>(eventsKey(termId)) ?? []).filter((event) => event.seq > since);
}

function appendEvent(termId: string, event: Omit<BoardEvent, "seq" | "at">, at: number): void {
  const log = kvGet<BoardEvent[]>(eventsKey(termId)) ?? [];
  const seq = (log[log.length - 1]?.seq ?? 0) + 1;
  kvSet(eventsKey(termId), [...log, { ...event, seq, at }].slice(-MAX_EVENTS));
  for (const wake of waiters.get(termId) ?? []) wake();
}

export const seenSeq = (termId: string): number => kvGet<number>(seenKey(termId)) ?? 0;
const markSeen = (termId: string, events: BoardEvent[]) => {
  const last = events[events.length - 1]?.seq;
  if (last !== undefined && last > seenSeq(termId)) kvSet(seenKey(termId), last);
};

/** Events the agent has not been told about yet, marked as told. */
export function takeUnseen(termId: string): BoardEvent[] {
  const events = getEvents(termId, seenSeq(termId));
  markSeen(termId, events);
  return events;
}

/** Resolves with the events after `since` (default: the unseen ones) as soon
 *  as there are any, or with none when the time runs out. */
export function waitEvents(termId: string, { since, timeoutMs, signal }: { since?: number; timeoutMs: number; signal?: AbortSignal }): Promise<BoardEvent[]> {
  const from = since ?? seenSeq(termId);
  const ready = getEvents(termId, from);
  if (ready.length) { markSeen(termId, ready); return Promise.resolve(ready); }
  return new Promise((resolve) => {
    const set = waiters.get(termId) ?? new Set();
    waiters.set(termId, set);
    const finish = () => {
      clearTimeout(timer);
      set.delete(wake);
      if (set.size === 0) waiters.delete(termId);
      signal?.removeEventListener("abort", finish);
      const events = getEvents(termId, from);
      markSeen(termId, events);
      resolve(events);
    };
    // Let a burst of ticks land together instead of waking the agent once per click.
    const wake = () => { clearTimeout(timer); timer = setTimeout(finish, 400); };
    let timer = setTimeout(finish, timeoutMs);
    set.add(wake);
    signal?.addEventListener("abort", finish);
  });
}

/** One line per event, the way the agent reads them. */
export function formatEvents(events: BoardEvent[]): string {
  return events.map((event) => {
    const what = `${event.itemId} "${event.text}"`;
    if (event.type === "answer") return `answered ${what}: ${event.value}`;
    if (event.type === "reply") return `replied on ${what}:${event.file ? ` file ${event.file}` : ""}${event.value ? ` text ${JSON.stringify(event.value)}` : ""}`;
    if (event.type === "dismiss") return `dismissed ${what}`;
    return `${event.type === "tick" ? "ticked" : "unticked"} ${what}`;
  }).join("\n");
}

// --------------------------------------------------------------- lifecycle

/** Follows the agent's session through deck's hooks: working, idle, ended.
 *  A fresh session (not a resume or a compaction) starts from a clean board;
 *  the old one is kept one level back. */
export function followSession(termId: string, event: string | undefined, source?: string, now = Date.now()): void {
  const board = kvGet<Board>(boardKey(termId));
  if (!board) return;
  if (event === "SessionStart" && (source === "startup" || source === "clear")) {
    // The agent's half starts over; the person's open items stay on their
    // list, now owned by the fresh session in this terminal.
    const full = getBoard(termId);
    if (board.items.length || board.now || full.items.length) {
      kvSet(prevKey(termId), full);
      const keep = full.items.filter((item) => item.owner === "user" && item.status !== "done" && item.status !== "dropped");
      save(termId, { ...emptyBoard(), items: keep, updatedAt: now });
    }
    return;
  }
  const state: AgentState | undefined = event === "Stop" || event === "Interrupt" ? "idle"
    : event === "SessionEnd" ? "ended"
    : event === "UserPromptSubmit" || event === "PreToolUse" || event === "PostToolUse" ? "working"
    : undefined;
  if (state && state !== board.state) save(termId, { ...getBoard(termId), state });
}

export const previousBoard = (termId: string): Board | undefined => kvGet<Board>(prevKey(termId));

/** Moves the person's open items of another terminal to this one, for an
 *  agent that took over work started in another tab. Ids already used here
 *  get a suffix. Returns how many moved. */
export function adoptItems(termId: string, from: string, now = Date.now()): number {
  if (from === termId) return 0;
  const source = getBoard(from);
  const moving = source.items.filter((item) => item.owner === "user" && item.status !== "done" && item.status !== "dropped");
  if (!moving.length) return 0;
  const target = getBoard(termId);
  const taken = new Set(target.items.map((item) => item.id));
  const rename = new Map<string, string>();
  for (const item of moving) {
    let id = item.id;
    for (let n = 2; taken.has(id); n++) id = `${item.id}-${n}`;
    taken.add(id);
    rename.set(item.id, id);
  }
  const moved = moving.map((item) => ({ ...item, id: rename.get(item.id)!, ...(item.parent ? { parent: rename.get(item.parent) ?? item.parent } : {}), termId, updatedAt: now }));
  save(from, { ...source, items: source.items.filter((item) => !moving.includes(item)) });
  save(termId, { ...target, items: [...target.items, ...moved], updatedAt: now });
  return moved.length;
}

/** Every terminal's open items for the person, as text, for `canvas show --all`. */
export function formatUserItems(): string {
  const items = getUserItems().filter((item) => !item.parent);
  return items.map((item) => `[${item.termId}] ${item.kind} ${item.id} ${item.status}: ${itemText(item)}`).join("\n");
}

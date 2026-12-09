import { createAdaptorServer } from "@hono/node-server";
import { app as electronApp } from "electron";
import fs from "node:fs";
import type { Server } from "node:http";
import { Hono, type Context } from "hono";
import { handleMcp, type JsonRpc } from "./orchestrator.js";
import { reviewTools } from "./review.js";
import { addFrame, clearFrames, frameByTitle, getFrames, parseFrame, pinFrame, removeFrame, removeFrameByTitle, updateFrame } from "./canvas.js";
import { ACTION_TYPES, adoptItems, clearBoard, followSession, formatBoard, formatEvents, formatUserItems, getBoard, getEvents, parseBoardText, patchBoard, patchItem, postBoard, removeItem, takeUnseen, waitEvents, type BoardDraft, type ItemPatch } from "./canvasBoard.js";
import { SERVER_PORT, serverPort, setServerPort } from "./port.js";
import { portCandidates, superviseServer, type ServerStatus, type Supervisor } from "./serverSupervisor.js";
import { applyHook, listSessions, requestReview, type HookPayload } from "./sessions.js";
import { recordActivity, type ActivityPayload } from "./activity.js";
import { noteTabWaiting } from "./alerts.js";
import { adoptManager } from "./managers.js";

// deck's local HTTP surface: Claude Code hooks curl into it and deck's own
// assistants reach their MCP tools through it. Loopback only.

let supervisor: Supervisor | undefined;
const statusListeners = new Set<(status: ServerStatus) => void>();
const startedAt = Date.now();

export function buildApp(): Hono {
  const app = new Hono();

  // Says which deck answers, so a hook or a script can tell a dev channel
  // from the installed one, and a stale DECK_PORT from a live one.
  app.get("/api/health", (c) => c.json({
    ok: true,
    app: "deck",
    channel: electronApp.isPackaged ? "stable" : "dev",
    version: electronApp.getVersion(),
    port: serverPort(),
    pid: process.pid,
    startedAt,
  }));

  app.post("/api/hook", async (c) => {
    const payload = (await c.req.json().catch(() => ({}))) as HookPayload;
    const term = c.req.header("x-deck-term") || null;
    applyHook(payload, term, c.req.header("x-deck-agent") === "codex" ? "codex" : "claude");
    recordActivity(payload as ActivityPayload, term);
    // A permission prompt: deck shows it already; the phone hears of it only if asked.
    if (term && payload.hook_event_name === "Notification" && ["permission_prompt", "elicitation_dialog"].includes(String(payload.notification_type))) {
      const session = listSessions().find((s) => s.term_id === term && s.status !== "ended");
      noteTabWaiting(term, session?.name || session?.title || "A Claude tab", String((payload as { message?: string }).message ?? "it needs your answer"));
    }
    if (term) followSession(term, payload.hook_event_name, payload.source);
    return c.json({ ok: true });
  });

  // The deck-review skill posts the agent's decisions summary as plain text
  // when it pauses for user verification before pushing.
  app.post("/api/review", async (c) => {
    const term = c.req.header("x-deck-term");
    const note = (await c.req.text().catch(() => "")).trim();
    if (term && note) requestReview(term, note);
    return c.json({ ok: Boolean(term && note) });
  });

  // The deck-canvas skill posts a drawing for the terminal's canvas panel:
  // JSON ({ title, format, content, ... }), or the raw drawing as the body
  // with the format and title in the query or headers, so an svg or a page
  // needs no escaping on the way in. The title names the tab; a title already
  // on the canvas is replaced rather than added.
  app.post("/api/canvas", async (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const isJson = (c.req.header("content-type") ?? "").includes("application/json");
    const input = isJson
      ? ((await c.req.json().catch(() => ({}))) as Record<string, unknown>)
      : {
          content: await c.req.text().catch(() => ""),
          format: c.req.query("format") ?? c.req.header("x-deck-format"),
          title: c.req.query("title") ?? c.req.header("x-deck-title"),
          language: c.req.query("language") ?? c.req.header("x-deck-language"),
          alt: c.req.query("alt") ?? c.req.header("x-deck-alt"),
        };
    const parsed = parseFrame(input);
    if ("error" in parsed) return c.json({ ok: false, error: parsed.error }, 400);
    const frames = addFrame(term, parsed.frame);
    return c.json({ ok: true, id: parsed.frame.id, frames: frames.length });
  });
  app.get("/api/canvas", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    return c.json({ ok: true, frames: getFrames(term), board: getBoard(term) });
  });

  // The board: typed items with ids that the agent posts as text (or JSON)
  // and the person ticks in the panel. See board.ts. The canvas CLI asks for
  // plain text answers, so an agent reads one short line, not a JSON dump.
  const wantsText = (c: Context) => c.req.query("format") === "text" || (c.req.header("accept") ?? "").includes("text/plain");
  const reply = (c: Context, text: string, data: Record<string, unknown>, status: 200 | 400 | 404 | 409 = 200) =>
    wantsText(c) ? c.text(`${text}\n`, status) : c.json({ ok: status === 200, ...data, ...(status === 200 ? {} : { error: text }) }, status);
  const fields = async (c: Context): Promise<Record<string, unknown>> => {
    const type = c.req.header("content-type") ?? "";
    if (type.includes("application/json")) return ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
    if (type.includes("form")) return (await c.req.parseBody().catch(() => ({}))) as Record<string, unknown>;
    return {};
  };
  const str = (value: unknown) => (typeof value === "string" ? value : undefined);
  const summary = (term: string) => {
    const items = getBoard(term).items.filter((item) => item.status !== "dropped");
    const open = items.filter((item) => item.owner === "user" && item.status !== "done").length;
    return `ok: ${items.length} items, ${open} open for the user`;
  };

  app.get("/api/canvas/board", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const board = getBoard(term);
    if (c.req.query("all") !== undefined) return c.text(`${formatUserItems() || "(no open items for the user)"}\n`);
    return wantsText(c) ? c.text(`${formatBoard(board) || "(empty board)"}\n`) : c.json({ ok: true, board });
  });
  // An agent taking over work another tab started takes its open items for the person.
  app.post("/api/canvas/adopt", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const from = c.req.query("from") ?? "";
    return reply(c, `ok: took ${adoptItems(term, from)} items from ${from}`, {});
  });
  app.put("/api/canvas/board", async (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const isJson = (c.req.header("content-type") ?? "").includes("application/json");
    let draft: BoardDraft;
    if (isJson) {
      draft = (await c.req.json().catch(() => ({ items: [] }))) as BoardDraft;
      if (!Array.isArray(draft.items)) return reply(c, "items must be a list", {}, 400);
    } else {
      const parsed = parseBoardText(await c.req.text().catch(() => ""));
      if ("errors" in parsed) return reply(c, parsed.errors.join("\n"), { errors: parsed.errors }, 400);
      draft = parsed.draft;
    }
    postBoard(term, draft, { replace: c.req.query("merge") === undefined });
    return reply(c, summary(term), { board: getBoard(term) });
  });
  app.patch("/api/canvas/board", async (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const body = await fields(c);
    patchBoard(term, { title: str(body.title), now: str(body.now), waiting: str(body.waiting) });
    return reply(c, "ok", { board: getBoard(term) });
  });
  app.patch("/api/canvas/items/:id", async (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const body = await fields(c);
    const patch: ItemPatch = {};
    if (str(body.text) !== undefined) patch.text = str(body.text);
    if (str(body.status)) patch.status = str(body.status) as ItemPatch["status"];
    if (str(body.see) !== undefined) patch.see = str(body.see)!.split(",").map((s) => s.trim()).filter(Boolean);
    if (str(body.reply) !== undefined) patch.reply = str(body.reply) === "text" || str(body.reply) === "screenshot" ? (str(body.reply) as "text") : null;
    for (const type of ACTION_TYPES) if (str(body[type]) !== undefined) patch.action = { type, value: str(body[type])! };
    const ifRev = body.ifRev !== undefined ? Number(body.ifRev) : undefined;
    const result = patchItem(term, c.req.param("id"), patch, { ifRev });
    if ("error" in result) return reply(c, result.error, {}, result.status);
    return reply(c, "ok", { item: result.board.items.find((item) => item.id === c.req.param("id")) });
  });
  app.delete("/api/canvas/items/:id", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    return removeItem(term, c.req.param("id")) ? reply(c, "ok", {}) : reply(c, `no item ${c.req.param("id")}`, {}, 404);
  });
  // What the person did, for the agent. `wait` holds the request open until
  // something happens (up to 30 minutes), so the agent sleeps instead of
  // polling; without `since` it returns what the agent has not seen yet.
  app.get("/api/canvas/events", async (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const since = c.req.query("since") !== undefined ? Number(c.req.query("since")) : undefined;
    const wait = Math.min(1800, Math.max(0, Number(c.req.query("wait") ?? 0) || 0));
    const events = wait > 0 ? await waitEvents(term, { since, timeoutMs: wait * 1000, signal: c.req.raw.signal }) : getEvents(term, since ?? 0);
    if (wantsText(c)) return c.text(events.length ? `${formatEvents(events)}\n` : `nothing in ${wait}s\n`);
    return c.json({ ok: true, events, seq: events[events.length - 1]?.seq ?? since ?? 0 });
  });
  // Read by the prompt hook: what the person did since the agent last
  // looked, as context for its next turn. Empty when there is nothing.
  app.get("/api/canvas/inbox", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.text("");
    const events = takeUnseen(term);
    return c.text(events.length ? `Deck canvas, since your last look the user:\n${formatEvents(events)}\n` : "");
  });
  app.patch("/api/canvas/frames", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const frame = frameByTitle(term, c.req.query("title") ?? "");
    if (!frame) return reply(c, `no attachment titled ${c.req.query("title") ?? ""}`, {}, 404);
    pinFrame(term, frame.id, c.req.query("pinned") !== "0");
    return reply(c, "ok", {});
  });
  app.delete("/api/canvas/frames", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const title = c.req.query("title") ?? "";
    return removeFrameByTitle(term, title) ? reply(c, "ok", {}) : reply(c, `no attachment titled ${title}`, {}, 404);
  });
  app.delete("/api/canvas/:id", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const id = c.req.param("id");
    const before = getFrames(term).length;
    return removeFrame(term, id).length < before ? reply(c, "ok", {}) : reply(c, `no attachment ${id}`, {}, 404);
  });
  // Rewrites one frame in place (a progress list the agent keeps current).
  app.put("/api/canvas/:id", async (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    const content = await c.req.text().catch(() => "");
    const frames = updateFrame(term, c.req.param("id"), content);
    return frames ? c.json({ ok: true }) : c.json({ ok: false, error: "no such frame, or empty content" }, 404);
  });
  app.delete("/api/canvas", (c) => {
    const term = c.req.header("x-deck-term");
    if (!term) return c.json({ ok: false, error: "x-deck-term header missing" }, 400);
    clearFrames(term);
    clearBoard(term);
    return c.json({ ok: true });
  });

  // The agent page's assistant reaches deck's tools here (MCP over HTTP with
  // plain JSON responses). Loopback only, like everything else on this server.
  app.post("/api/mcp", async (c) => {
    const message = (await c.req.json().catch(() => null)) as JsonRpc | null;
    if (!message?.method) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
    const { status, body } = await handleMcp(message);
    return body === undefined ? c.body(null, 202) : c.json(body, status as 200);
  });
  app.get("/api/mcp", (c) => c.body(null, 405));

  // A manager's own address: the same tools, but deck knows which tab calls,
  // so the workers it starts hang under it. The id comes from the manager's
  // terminal ($DECK_TERM_ID), and only ties tabs together.
  app.post("/api/mcp/term/:term", async (c) => {
    const message = (await c.req.json().catch(() => null)) as JsonRpc | null;
    if (!message?.method) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
    adoptManager(c.req.param("term"));
    const { status, body } = await handleMcp(message, undefined, c.req.param("term"));
    return body === undefined ? c.body(null, 202) : c.json(body, status as 200);
  });
  app.get("/api/mcp/term/:term", (c) => c.body(null, 405));
  app.delete("/api/mcp/term/:term", (c) => c.body(null, 200));
  app.delete("/api/mcp", (c) => c.body(null, 200));

  // The review assistant of one PR gets tools bound to that PR, so its draft
  // comments can only land on the review it belongs to.
  app.post("/api/mcp/review/:owner/:name/:number", async (c) => {
    const message = (await c.req.json().catch(() => null)) as JsonRpc | null;
    if (!message?.method) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
    const { owner, name, number } = c.req.param();
    const { status, body } = await handleMcp(message, reviewTools(`${owner}/${name}`, Number(number)));
    return body === undefined ? c.body(null, 202) : c.json(body, status as 200);
  });
  app.get("/api/mcp/review/:owner/:name/:number", (c) => c.body(null, 405));
  app.delete("/api/mcp/review/:owner/:name/:number", (c) => c.body(null, 200));

  return app;
}

/** Where deck's own assistants reach its MCP tools; follows the port the
 *  server actually got. */
export function mcpUrl(): string {
  return `http://127.0.0.1:${serverPort()}/api/mcp`;
}

interface ServerFile {
  port: number;
  pid: number;
  startedAt: number;
}

function readServerFile(file: string | undefined): ServerFile | undefined {
  if (!file) return undefined;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as ServerFile;
    return Number.isInteger(parsed.port) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export interface StartServerOptions {
  /** Records the port deck listens on: the next start tries it first, so
   *  terminals that outlive a relaunch keep reaching deck, and a script that
   *  only knows the channel can find the port. */
  stateFile?: string;
  log?: (line: string) => void;
}

/** Starts listening and keeps at it. Resolves once the first round of ports
 *  is over, so terminals opened after it get the port deck really has. */
export function startServer(opts: StartServerOptions = {}): Promise<void> {
  supervisor?.stop();
  const app = buildApp();
  const candidates = portCandidates(SERVER_PORT, readServerFile(opts.stateFile)?.port);
  setServerPort(candidates[0] ?? SERVER_PORT);
  const current = superviseServer({
    create: () => createAdaptorServer({ fetch: app.fetch }) as Server,
    candidates,
    log: opts.log,
    onStatus: (status) => {
      for (const listener of statusListeners) listener(status);
    },
    onListening: (port) => {
      setServerPort(port);
      if (!opts.stateFile) return;
      try {
        fs.writeFileSync(opts.stateFile, JSON.stringify({ port, pid: process.pid, startedAt } satisfies ServerFile));
      } catch (err) {
        opts.log?.(`server: could not write ${opts.stateFile}: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
  supervisor = current;
  return current.ready;
}

export function serverStatus(): ServerStatus {
  return supervisor?.status() ?? { state: "starting", requestedPort: SERVER_PORT, failures: 0, since: startedAt };
}

export function onServerStatus(listener: (status: ServerStatus) => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

export function retryServer(): void {
  supervisor?.retryNow();
}

export function stopServer(): void {
  supervisor?.stop();
  supervisor = undefined;
}

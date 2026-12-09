import { serve, type ServerType } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { handleMcp, type JsonRpc } from "./orchestrator.js";
import { reviewTools } from "./review.js";
import { addFrame, clearFrames, frameByTitle, getFrames, parseFrame, pinFrame, removeFrame, removeFrameByTitle, updateFrame } from "./canvas.js";
import { ACTION_TYPES, adoptItems, clearBoard, followSession, formatBoard, formatEvents, formatUserItems, getBoard, getEvents, parseBoardText, patchBoard, patchItem, postBoard, removeItem, takeUnseen, waitEvents, type BoardDraft, type ItemPatch } from "./canvasBoard.js";
import { SERVER_PORT } from "./port.js";
import { applyHook, requestReview, type HookPayload } from "./sessions.js";

// deck's local HTTP surface: Claude Code hooks curl into it and deck's own
// assistants reach their MCP tools through it. Loopback only.

let server: ServerType | undefined;

export function buildApp(): Hono {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.post("/api/hook", async (c) => {
    const payload = (await c.req.json().catch(() => ({}))) as HookPayload;
    const term = c.req.header("x-deck-term") || null;
    applyHook(payload, term, c.req.header("x-deck-agent") === "codex" ? "codex" : "claude");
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

export const MCP_URL = `http://127.0.0.1:${SERVER_PORT}/api/mcp`;

export function startServer(attempt = 0): void {
  const app = buildApp();
  server = serve({ fetch: app.fetch, port: SERVER_PORT, hostname: "127.0.0.1" });
  // Dev watch-restarts overlap with the old instance for a moment; retry
  // until the previous process releases the port.
  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE" && attempt < 10) {
      server?.close();
      setTimeout(() => startServer(attempt + 1), 500);
    }
  });
}

export function stopServer(): void {
  server?.close();
  server = undefined;
}

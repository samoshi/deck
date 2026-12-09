import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => new Map<string, string>());
vi.mock("../src/main/db.js", () => ({
  kvGet: (key: string) => (kv.has(key) ? JSON.parse(kv.get(key)!) : undefined),
  kvSet: (key: string, value: unknown) => kv.set(key, JSON.stringify(value)),
}));
vi.mock("../src/main/orchestrator.js", () => ({ handleMcp: async () => ({ status: 200, body: {} }) }));
vi.mock("../src/main/review.js", () => ({ reviewTools: () => [] }));
vi.mock("../src/main/sessions.js", () => ({ applyHook: () => {}, requestReview: () => {} }));
const board = await import("../src/main/canvasBoard.js");
const { buildApp } = await import("../src/main/server.js");

const BOARD = `# Fix the login redirect
now: Reading the auth middleware
waiting: your screenshot on t2
task t1: Rebuild the app
  t1a run: npm run build
  t1b: Restart Deck
task t2: Open the [deploy job](https://jenkins.example/job/deploy) and press Build
  reply: screenshot
  see: d1, Flow
decision d1: Deploy now or after review? | now | after review
step read done: Read the middleware
step fix doing: Patch the redirect check
finding f1: The redirect drops the query string`;

const draft = (text: string) => {
  const parsed = board.parseBoardText(text);
  if ("errors" in parsed) throw new Error(parsed.errors.join("\n"));
  return parsed.draft;
};
const item = (term: string, id: string) => board.getBoard(term).items.find((other) => other.id === id)!;

const settle = () => vi.advanceTimersByTimeAsync(board.TICK_GRACE_MS + 500);

describe("canvas board", () => {
  beforeEach(() => { kv.clear(); vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
  afterEach(() => vi.useRealTimers());

  it("reads the board text into typed items with owners, actions, links and sub-steps", () => {
    const parsed = draft(BOARD);
    expect(parsed).toMatchObject({ title: "Fix the login redirect", now: "Reading the auth middleware", waiting: "your screenshot on t2" });
    expect(parsed.items.map((item) => [item.id, item.kind, item.parent ?? ""])).toEqual([
      ["t1", "task", ""], ["t1a", "task", "t1"], ["t1b", "task", "t1"], ["t2", "task", ""], ["d1", "decision", ""], ["read", "step", ""], ["fix", "step", ""], ["f1", "finding", ""],
    ]);
    expect(parsed.items[1]).toMatchObject({ text: "", action: { type: "run", value: "npm run build" } });
    expect(parsed.items[3]).toMatchObject({ reply: "screenshot", see: ["d1", "Flow"] });
    expect(parsed.items[4]).toMatchObject({ text: "Deploy now or after review?", options: ["now", "after review"] });
    expect(parsed.items[5].status).toBe("done");
    board.postBoard("term", parsed);
    expect(item("term", "t1").owner).toBe("user");
    expect(item("term", "read").owner).toBe("agent");
  });

  it("refuses walls of text and unreadable lines, all at once", () => {
    const result = board.parseBoardText(`task t1: ${"x".repeat(150)}\nwhatever this is: text\ntask t2: ok\n  reply: video`);
    expect("errors" in result && result.errors).toEqual([
      expect.stringContaining("line 1: 150 characters"),
      expect.stringContaining("line 2: cannot read"),
      expect.stringContaining("line 4: reply must be"),
    ]);
  });

  it("limits the item line to 140 characters but never the text to copy", () => {
    const paste = "SELECT id, status FROM policies WHERE ".padEnd(420, "x");
    const parsed = draft(`task t1: Paste this into the query editor\n  paste: ${paste}\ntask t2 paste: ${paste}`);
    expect(parsed.items[0].action).toEqual({ type: "paste", value: paste });
    expect(parsed.items[1]).toMatchObject({ text: "", action: { type: "paste", value: paste } });
    board.postBoard("term", parsed);
    expect(board.formatBoard(board.getBoard("term"))).toContain(`  paste: ${paste}`);
    expect(board.patchItem("term", "t1", { action: { type: "paste", value: `${paste}${paste}` } })).toHaveProperty("board");
    expect(board.parseBoardText(`task t3: ${"y".repeat(141)}`)).toHaveProperty("errors");
  });

  it("gives items without an id one from their text, so a repost of the same line keeps its tick", () => {
    board.postBoard("term", draft("task: Open settings\n  run: open x"));
    const id = board.getBoard("term").items[0].id;
    expect(id).toBe("open-settings");
    board.tickItem("term", id);
    board.postBoard("term", draft("now: next\ntask: Open settings\n  run: open x\ntask: Second"));
    expect(item("term", id).status).toBe("done");
  });

  it("keeps the user's ticks, answers and replies when the agent reposts, and drops what the post leaves out", () => {
    board.postBoard("term", draft(BOARD), { now: 1 });
    board.tickItem("term", "t1a", 2);
    board.answerItem("term", "d1", "now", 3);
    board.replyItem("term", "t2", { file: "/tmp/shot.png" }, 4);
    // The agent reposts from its own stale copy: t1a open, d1 unanswered, f1 gone.
    board.postBoard("term", draft(BOARD.replace("finding f1: The redirect drops the query string", "").replace("t1a run:", "t1a open run:")), { now: 5 });
    expect(item("term", "t1a")).toMatchObject({ status: "done", updatedBy: "user" });
    expect(item("term", "d1")).toMatchObject({ answer: "now", status: "done" });
    expect(item("term", "t2").replies).toEqual([{ file: "/tmp/shot.png", at: 4 }]);
    expect(item("term", "f1").status).toBe("dropped");
    // A merge (canvas add) keeps what it does not mention.
    board.postBoard("term", draft("finding f2: new"), { replace: false, now: 6 });
    expect(item("term", "fix").status).toBe("doing");
    expect(board.getBoard("term").now).toBe("Reading the auth middleware");
    // A full post without now/waiting clears them: it says everything still true.
    board.postBoard("term", draft("task t1: Rebuild the app"), { now: 7 });
    expect([board.getBoard("term").now, board.getBoard("term").waiting]).toEqual([undefined, undefined]);
  });

  it("patches one item, refusing a stale rev, and removes an item with its sub-steps", () => {
    board.postBoard("term", draft(BOARD));
    const rev = item("term", "fix").rev;
    expect(board.patchItem("term", "fix", { status: "done" }, { ifRev: rev + 5 })).toMatchObject({ status: 409 });
    expect(board.patchItem("term", "fix", { status: "done" }, { ifRev: rev })).toHaveProperty("board");
    expect(item("term", "fix")).toMatchObject({ status: "done", rev: rev + 1 });
    expect(board.patchItem("term", "nope", {})).toMatchObject({ status: 404 });
    expect(board.patchItem("term", "fix", { text: "x".repeat(300) })).toMatchObject({ status: 400 });
    board.removeItem("term", "t1");
    expect(board.getBoard("term").items.map((item) => item.id)).not.toContain("t1a");
    expect(board.removeItem("term", "t1")).toBeUndefined();
  });

  it("holds a tick for the grace window, lets an untick inside it cancel it, and logs it after", async () => {
    board.postBoard("term", draft(BOARD));
    board.tickItem("term", "t1", 1_000);
    expect(item("term", "t1")).toMatchObject({ status: "done", pendingUntil: 1_000 + board.TICK_GRACE_MS });
    expect(board.getEvents("term")).toEqual([]);
    board.tickItem("term", "t1", 2_000);
    expect(item("term", "t1").status).toBe("open");
    expect(item("term", "t1").pendingUntil).toBeUndefined();
    await settle();
    expect(board.getEvents("term")).toEqual([]);

    board.tickItem("term", "t1");
    await settle();
    expect(item("term", "t1").pendingUntil).toBeUndefined();
    expect(board.getEvents("term").map((event) => event.type)).toEqual(["tick"]);
    // After the window an untick is news for the agent.
    board.tickItem("term", "t1");
    expect(board.getEvents("term").map((event) => event.type)).toEqual(["tick", "untick"]);
  });

  it("logs what the user did and wakes a waiting agent once per burst, marking it seen", async () => {
    board.postBoard("term", draft(BOARD));
    board.tickItem("term", "t1");
    await settle();
    expect(board.takeUnseen("term").map((event) => event.type)).toEqual(["tick"]);
    expect(board.takeUnseen("term")).toEqual([]);

    const waiting = board.waitEvents("term", { timeoutMs: 60_000 });
    board.tickItem("term", "t1a");
    board.replyItem("term", "t2", { text: "build 42 green" });
    // The reply wakes the agent at once; the tick follows after its grace window.
    await vi.advanceTimersByTimeAsync(500);
    expect((await waiting).map((event) => event.type)).toEqual(["reply"]);
    const next = board.waitEvents("term", { timeoutMs: 60_000 });
    await settle();
    const events = await next;
    expect(board.formatEvents(events)).toBe('ticked t1a "npm run build"');
    expect(board.takeUnseen("term")).toEqual([]);
    const none = board.waitEvents("term", { timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(60);
    expect(await none).toEqual([]);
    // Two agents waiting on one terminal both hear the same tick.
    const both = Promise.all([board.waitEvents("term", { timeoutMs: 60_000 }), board.waitEvents("term", { timeoutMs: 60_000 })]);
    board.tickItem("term", "t1");
    await vi.advanceTimersByTimeAsync(500);
    expect((await both).map((events) => events.map((event) => event.type))).toEqual([["untick"], ["untick"]]);
  });

  it("keeps one list of the person's items across terminals, each owned by its terminal", () => {
    board.postBoard("manager", draft("now: planning\ntask t1: Approve the plan\nstep s1: Plan"));
    board.postBoard("worker", draft("task t1: Paste the token\n  paste: abc\nfinding f1: x"));
    expect(board.getUserItems().map((item) => [item.termId, item.id, item.text])).toEqual([["manager", "t1", "Approve the plan"], ["worker", "t1", "Paste the token"]]);
    expect(board.getBoard("manager").items.map((item) => item.id)).toEqual(["s1", "t1"]);
    // A repost in one terminal leaves the other's items alone.
    board.postBoard("worker", draft("task t2: Something else"));
    expect(board.getUserItems().map((item) => `${item.termId}:${item.id}`)).toEqual(["manager:t1", "worker:t2"]);
    board.tickItem("manager", "t1");
    expect(board.getBoard("worker").items.find((item) => item.id === "t1")?.status).toBe("dropped");
    expect(item("manager", "t1").status).toBe("done");
  });

  it("keeps an item the person dismissed dismissed when the agent reposts it", () => {
    board.postBoard("term", draft(BOARD));
    board.dismissItem("term", "t2");
    board.postBoard("term", draft(BOARD));
    expect(item("term", "t2").status).toBe("dropped");
    expect(board.getUserItems().map((item) => item.id)).not.toContain("t2");
  });

  it("lets an agent in another tab adopt the person's open items", () => {
    board.postBoard("old", draft("task t1: Open\ntask t2: Done one\ntask t3: With steps\n  t3a: sub"));
    board.postBoard("new", draft("task t1: Mine already"));
    board.tickItem("old", "t2");
    expect(board.adoptItems("new", "old")).toBe(3);
    expect(board.getBoard("new").items.map((item) => [item.id, item.parent ?? ""])).toEqual([["t1", ""], ["t1-2", ""], ["t3", ""], ["t3a", "t3"]]);
    expect(board.getBoard("old").items.map((item) => item.id)).toEqual(["t2"]);
    expect(board.formatUserItems()).toContain("[new] task t1-2 open: Open");
  });

  it("follows the session, and a fresh start resets the agent's half but keeps the person's open items", () => {
    board.followSession("term", "Stop");
    expect(kv.has("board:term")).toBe(false);
    board.postBoard("term", draft(BOARD));
    board.followSession("term", "Stop");
    expect(board.getBoard("term").state).toBe("idle");
    board.followSession("term", "PostToolUse");
    expect(board.getBoard("term").state).toBe("working");
    board.followSession("term", "SessionStart", "resume");
    expect(board.getBoard("term").items).toHaveLength(8);
    board.tickItem("term", "t1");
    board.followSession("term", "SessionStart", "startup");
    const after = board.getBoard("term");
    expect(after.items.map((item) => item.id)).toEqual(["t1a", "t1b", "t2", "d1"]);
    expect(after.now).toBeUndefined();
    expect(board.previousBoard("term")?.items).toHaveLength(8);
  });

  it("prints the board back in the form the agent posts it", () => {
    board.postBoard("term", draft(BOARD));
    board.tickItem("term", "t1a");
    const text = board.formatBoard(board.getBoard("term"));
    expect(text).toContain("task t1 open: Rebuild the app\n  t1a done run: npm run build\n  t1b open: Restart Deck");
    expect(text).toContain("decision d1 open: Deploy now or after review? | now | after review");
    expect(board.parseBoardText(text)).toHaveProperty("draft");
  });
});

describe("canvas board over http", () => {
  beforeEach(() => kv.clear());
  const app = buildApp();
  const call = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { "x-deck-term": "web", accept: "text/plain", ...(init.headers ?? {}) } });

  it("posts the board as text, patches and deletes items, and answers in one line", async () => {
    let res = await call("/api/canvas/board", { method: "PUT", body: BOARD, headers: { "content-type": "text/plain" } });
    expect(await res.text()).toBe("ok: 8 items, 5 open for the user\n");
    res = await call("/api/canvas/board", { method: "PUT", body: "nonsense here: x", headers: { "content-type": "text/plain" } });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("line 1: cannot read");
    res = await call("/api/canvas/items/fix", { method: "PATCH", body: new URLSearchParams({ status: "done" }) });
    expect(await res.text()).toBe("ok\n");
    expect(item("web", "fix").status).toBe("done");
    res = await call("/api/canvas/board", { method: "PATCH", body: new URLSearchParams({ waiting: "" }) });
    expect(board.getBoard("web").waiting).toBeUndefined();
    expect((await call("/api/canvas/items/t1", { method: "DELETE" })).status).toBe(200);
    expect((await call("/api/canvas/items/t1", { method: "DELETE" })).status).toBe(404);
    expect(await (await call("/api/canvas/board")).text()).toContain("step fix done: Patch the redirect check");
  });

  it("deletes one attachment by id or title, which used to be a 404", async () => {
    const post = async (title: string) => (await (await app.request(`/api/canvas?format=markdown`, { method: "POST", body: "# hi", headers: { "x-deck-term": "web", "x-deck-title": title } })).json()) as { id: string };
    const { id } = await post("Randy");
    await post("Flow");
    expect((await call(`/api/canvas/${id}`, { method: "DELETE" })).status).toBe(200);
    expect((await call(`/api/canvas/${id}`, { method: "DELETE" })).status).toBe(404);
    expect((await call(`/api/canvas/frames?title=flow`, { method: "DELETE" })).status).toBe(200);
    const all = (await (await app.request("/api/canvas", { headers: { "x-deck-term": "web" } })).json()) as { frames: unknown[] };
    expect(all.frames).toEqual([]);
  });

  it("holds an events request open until the user acts, and hands unseen events to the prompt hook once", { timeout: 15_000 }, async () => {
    await call("/api/canvas/board", { method: "PUT", body: BOARD, headers: { "content-type": "text/plain" } });
    const pending = call("/api/canvas/events?wait=5");
    setTimeout(() => board.answerItem("web", "d1", "after review"), 50);
    expect(await (await pending).text()).toBe('answered d1 "Deploy now or after review?": after review\n');
    expect(await (await call("/api/canvas/inbox")).text()).toBe("");
    board.tickItem("web", "t2");
    expect(await (await call("/api/canvas/inbox")).text()).toBe("");
    await new Promise((resolve) => setTimeout(resolve, board.TICK_GRACE_MS + 100));
    expect(await (await call("/api/canvas/inbox")).text()).toContain('ticked t2 "Open the [deploy job]');
    expect(await (await call("/api/canvas/inbox")).text()).toBe("");
    expect(await (await call("/api/canvas/events?wait=1")).text()).toBe("nothing in 1s\n");
  });
});

import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  created: [] as unknown[], sent: [] as unknown[], filed: [] as unknown[], announced: [] as unknown[], unpinged: [] as string[], killed: [] as string[], typing: new Set<string>(), nextTerm: 9,
  sessions: [
    { session_id: "s1", agent: "claude", cwd: "/repos/api", status: "idle", term_id: "t1" },
    { session_id: "s2", agent: "codex", cwd: "/repos/api", status: "idle", term_id: null },
    { session_id: "s3", agent: "codex", cwd: "/repos/api", status: "ended", term_id: null },
    { session_id: "s4", agent: "claude", cwd: "/repos/api", status: "working", term_id: "t4", name: "worker-a" },
  ] as Record<string, unknown>[],
}));
const kv = vi.hoisted(() => new Map<string, string>());
vi.mock("../src/main/db.js", () => ({
  kvGet: (key: string) => (kv.has(key) ? JSON.parse(kv.get(key)!) : undefined),
  kvSet: (key: string, value: unknown) => kv.set(key, JSON.stringify(value)),
}));
const raised = vi.hoisted(() => ({ questions: [] as Record<string, unknown>[], pings: [] as Record<string, unknown>[] }));
vi.mock("../src/main/alerts.js", () => ({
  raiseQuestion: (q: Record<string, unknown>) => { raised.questions.push(q); return q; },
  raisePing: (p: Record<string, unknown>) => { raised.pings.push(p); return p; },
}));
vi.mock("../src/main/autofix.js", () => ({ checkoutFor: (repo: string) => (repo.endsWith("api") ? "/repos/api" : undefined), fixPrompt: () => "fix", runningFixes: () => [], startFix: vi.fn() }));
vi.mock("../src/main/github.js", () => ({ prDetail: async () => null }));
vi.mock("../src/main/indexer.js", () => ({ lastMessages: (id: string, limit: number) => [{ role: "assistant", text: `${id} ${limit}`, ts: 0 }] }));
vi.mock("../src/main/board/board.js", () => ({ createIssue: vi.fn(), getBoardCache: () => ({ issues: [{ key: "APP-1" }, { key: "APP-2" }, { key: "OPS-9" }, { key: "api#12" }] }), searchIssues: async (query: string) => [{ key: "APP-5", summary: query }] }));
vi.mock("../src/main/board/provider.js", () => ({ boardProvider: () => ({ label: "Jira" }) }));
vi.mock("../src/main/prInbox.js", async () => ({ ...(await import("../src/main/prInbox.js")), getPrInbox: () => undefined, refreshPrInbox: vi.fn() }));
vi.mock("../src/main/providers.js", () => ({ listRepos: () => [{ name: "api", path: "/repos/api" }] }));
vi.mock("../src/main/pty.js", () => ({
  createTerm: async (opts: unknown) => { state.created.push(opts); return { id: `t${state.nextTerm}` }; },
  sendToTerm: (id: string, text: string) => state.sent.push({ id, text }),
  killTerm: (id: string) => state.killed.push(id),
  userTypedWithin: (id: string) => state.typing.has(id),
  announcePing: (id: string, title: string, reason: string) => state.announced.push({ id, title, reason }),
  fileTermInGroup: async (id: string, name: string) => { state.filed.push({ id, name }); return { term_id: id, group: name || null }; },
}));
vi.mock("../src/main/settings.js", async () => {
  const { defaultSettings } = await import("../src/shared/settings.js");
  return { getSettings: () => defaultSettings };
});
vi.mock("../src/main/sessions.js", () => ({
  pingSession: (target: { sessionId?: string; termId?: string }, reason: string) => {
    if (target.sessionId === "s2") throw new Error("That session is not running in a deck terminal");
    return { session_id: target.sessionId ?? "s1", term_id: target.termId ?? "t1", name: "anva6-f6", title: "x", ping_reason: reason };
  },
  unpingTerm: (id: string) => { state.unpinged.push(id); return true; },
  listSessions: () => state.sessions,
  termPlacement: (id: string) => (id === "tm" ? { layer: "layer-unasked", group: "g-unasked" } : {}),
  termWorkspace: (id: string) => (id === "tm" ? "ws-home" : undefined),
}));
const { boardProjects, handleMcp, toolNames } = await import("../src/main/orchestrator.js");
const { answerItem, getBoard } = await import("../src/main/canvasBoard.js");

const call = (name: string, args: Record<string, unknown> = {}) => handleMcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
const text = (r: Awaited<ReturnType<typeof handleMcp>>) => (r.body as { result: { content: { text: string }[]; isError?: boolean } }).result;

describe("deck MCP server", () => {
  it("speaks enough MCP for the CLIs: initialize, notifications, ping, tools/list", async () => {
    const init = await handleMcp({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    expect(init.body).toMatchObject({ id: 0, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "deck" } } });
    expect((init.body as { result: { instructions: string } }).result.instructions).toContain("close_session");
    expect(await handleMcp({ jsonrpc: "2.0", method: "notifications/initialized" })).toEqual({ status: 202 });
    expect((await handleMcp({ jsonrpc: "2.0", id: 2, method: "ping" })).body).toMatchObject({ result: {} });
    const list = (await handleMcp({ jsonrpc: "2.0", id: 3, method: "tools/list" })).body as { result: { tools: { name: string; inputSchema: { required?: string[] } }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual(toolNames());
    expect(list.result.tools.find((t) => t.name === "start_agent")?.inputSchema.required).toEqual(["prompt"]);
    expect((await handleMcp({ jsonrpc: "2.0", id: 4, method: "resources/list" })).body).toMatchObject({ error: { code: -32601 } });
  });
  it("lists live sessions and reads transcripts", async () => {
    expect(JSON.parse(text(await call("list_sessions")).content[0].text).map((s: { session_id: string }) => s.session_id)).toEqual(["s1", "s2", "s4"]);
    expect(text(await call("read_session", { session_id: "s1", limit: 5 })).content[0].text).toContain("s1 5");
  });
  it("sends to sessions only when they run in a deck terminal", async () => {
    expect(text(await call("send_to_session", { session_id: "s1", text: "yes" })).isError).toBeUndefined();
    expect(state.sent).toEqual([{ id: "t1", text: "yes" }]);
    expect(text(await call("send_to_session", { session_id: "s2", text: "yes" }))).toMatchObject({ isError: true });
  });
  it("does not type into a session that is mid-turn or under the user's fingers", async () => {
    state.sent.length = 0;
    const busy = text(await call("send_to_session", { session_id: "s4", text: "next" }));
    expect(busy.isError).toBe(true);
    expect(busy.content[0].text).toContain('SendMessage to "worker-a"');
    state.typing.add("t1");
    expect(text(await call("send_to_session", { session_id: "s1", text: "next" })).isError).toBe(true);
    expect(state.sent).toEqual([]);
    expect(text(await call("send_to_session", { session_id: "s1", text: "next", force: true })).isError).toBeUndefined();
    expect(state.sent).toEqual([{ id: "t1", text: "next" }]);
    state.typing.clear();
  });
  it("closes a tab outright, but not one whose agent is busy unless forced", async () => {
    expect(text(await call("close_session", { session_id: "s4" })).isError).toBe(true);
    expect(JSON.parse(text(await call("close_session", { session_id: "s1" })).content[0].text)).toEqual({ term_id: "t1", closed: true });
    expect(text(await call("close_session", { session_id: "s4", force: true })).isError).toBeUndefined();
    expect(text(await call("close_session", { term_id: "t7" })).isError).toBeUndefined();
    expect(state.killed).toEqual(["t1", "t4", "t7"]);
    expect(text(await call("close_session", {})).isError).toBe(true);
  });
  it("names workers, waits for them to report in, and never opens the same job twice", async () => {
    state.nextTerm = 20;
    state.sessions.push({ session_id: "s20", agent: "claude", cwd: "/repos/api", status: "working", term_id: "t20" });
    const first = JSON.parse(text(await call("start_agent", { cwd: "/repos/api", prompt: "Fix APP-7", name: "app-7" })).content[0].text);
    expect(first).toMatchObject({ term_id: "t20", name: "app-7", started: true, session_id: "s20" });
    expect(state.created.at(-1)).toMatchObject({ name: "app-7", closeOnExit: true });
    state.nextTerm = 21;
    const again = JSON.parse(text(await call("start_agent", { cwd: "/repos/api", prompt: "Fix APP-7 " })).content[0].text);
    expect(again).toMatchObject({ term_id: "t20", deduped: true, status: "working" });
    const silent = JSON.parse(text(await call("start_agent", { cwd: "/repos/api", prompt: "Other", wait_seconds: 1 })).content[0].text);
    expect(silent).toMatchObject({ term_id: "t21", started: false });
    expect(silent.note).toContain("ping_session");
    state.nextTerm = 9;
  });
  it("starts agents in a known checkout", async () => {
    const started = text(await call("start_agent", { repo: "acme/api", prompt: "Fix APP-5", issue_key: "APP-5", agent: "codex", wait_seconds: 0 }));
    expect(JSON.parse(started.content[0].text)).toEqual({ term_id: "t9", cwd: "/repos/api", agent: "codex" });
    expect(state.created.at(-1)).toEqual({ cwd: "/repos/api", agent: "codex", prompt: "Fix APP-5", name: undefined, closeOnExit: true, issueKey: "APP-5" });
    const missing = text(await call("start_agent", { repo: "nowhere", prompt: "x" }));
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain("list_repos");
  });
  it("files tabs under a group at start or later", async () => {
    const started = text(await call("start_agent", { repo: "acme/api", prompt: "x", group: "Manager", wait_seconds: 0 }));
    expect(JSON.parse(started.content[0].text)).toMatchObject({ term_id: "t9", group: "Manager" });
    expect(JSON.parse(text(await call("set_group", { session_id: "s1", group: "Manager" })).content[0].text)).toEqual({ term_id: "t1", group: "Manager" });
    expect(text(await call("set_group", { term_id: "t4", group: "" })).isError).toBeUndefined();
    expect(state.filed).toEqual([{ id: "t9", name: "Manager" }, { id: "t1", name: "Manager" }, { id: "t4", name: "" }]);
    expect(text(await call("set_group", { session_id: "s2", group: "Manager" }))).toMatchObject({ isError: true });
  });
  it("pings a session with a notification and clears it", async () => {
    expect(JSON.parse(text(await call("ping_session", { session_id: "s1", reason: "Go on the push?" })).content[0].text)).toEqual({ session_id: "s1", term_id: "t1", pinged: true });
    expect(state.announced).toEqual([{ id: "t1", title: "anva6-f6", reason: "Go on the push?" }]);
    expect(text(await call("ping_session", { session_id: "s1", reason: " " })).isError).toBe(true);
    expect(text(await call("ping_session", { reason: "x" })).isError).toBe(true);
    expect(text(await call("ping_session", { session_id: "s2", reason: "x" })).isError).toBe(true);
    expect(JSON.parse(text(await call("unping_session", { session_id: "s1" })).content[0].text)).toEqual({ term_id: "t1", cleared: true });
    expect(state.unpinged).toEqual(["t1"]);
  });
  it("reports unknown tools and searches the tracker", async () => {
    expect((await call("nope")).body).toMatchObject({ error: { code: -32602 } });
    expect(text(await call("search_issues", { query: "project = APP" })).content[0].text).toContain("project = APP");
    expect(text(await call("pr_inbox")).content[0].text).toContain("No PR data yet");
    expect(boardProjects()).toEqual(["APP", "OPS", "api"]);
  });

  describe("a manager tab as the caller (the Fable-to-Opus incident)", () => {
    const asManager = (name: string, args: Record<string, unknown> = {}) => handleMcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, undefined, "tm");

    it("refuses to force-close or force-type into a busy worker without the user's answer", async () => {
      const killed = state.killed.length, sent = state.sent.length;
      const close = text(await asManager("close_session", { session_id: "s4", force: true }));
      expect(close.isError).toBe(true);
      expect(close.content[0].text).toContain("ask_user");
      expect(text(await asManager("send_to_session", { session_id: "s4", text: "/model opus", force: true })).isError).toBe(true);
      expect(text(await asManager("close_session", { session_id: "s4", force: true, approval: "made-up" })).isError).toBe(true);
      expect(state.killed.length).toBe(killed);
      expect(state.sent.length).toBe(sent);
      // An idle session closes without asking.
      expect(text(await asManager("close_session", { session_id: "s1" })).isError).toBeUndefined();
    });

    it("asks the user on the board and every channel, then lets the answer through", async () => {
      const pending = asManager("ask_user", { question: "Restart both Fable workers on Opus? About 10 minutes of their work is lost.", options: ["Keep them on Fable", "Restart on Opus"], urgent: true, wait_seconds: 5 });
      await vi.waitFor(() => expect(raised.questions.length).toBe(1));
      const question = raised.questions[0] as { termId: string; itemId: string; options: string[]; urgent: boolean };
      expect(question).toMatchObject({ termId: "tm", options: ["Keep them on Fable", "Restart on Opus"], urgent: true });
      expect(getBoard("tm").items.find((i) => i.id === question.itemId)).toMatchObject({ kind: "decision", status: "open" });
      answerItem("tm", question.itemId, "Restart on Opus");
      const result = JSON.parse(text(await pending).content[0].text);
      expect(result).toMatchObject({ decision_id: question.itemId, answered: true, answer: "Restart on Opus" });
      expect(text(await asManager("close_session", { session_id: "s4", force: true, approval: question.itemId })).isError).toBeUndefined();
      expect(state.killed.at(-1)).toBe("t4");
    });

    it("never treats a timeout as a yes", async () => {
      const result = JSON.parse(text(await asManager("ask_user", { question: "Rerun the pilot?", options: ["No", "Yes"], wait_seconds: 0 })).content[0].text);
      expect(result).toMatchObject({ answered: false });
      expect(result.note).toContain("Never assume a yes");
      expect(text(await asManager("close_session", { session_id: "s4", force: true, approval: result.decision_id })).isError).toBe(true);
      expect(text(await asManager("ask_user", { question: "Go?", options: ["Yes"] })).isError).toBe(true);
      expect(text(await call("ask_user", { question: "Go?", options: ["Yes", "No"] })).isError).toBe(true);
    });

    it("starts a worker on the model asked for", async () => {
      await asManager("start_agent", { cwd: "/repos/api", prompt: "Build the CLI", model: "opus", wait_seconds: 0 });
      expect(state.created.at(-1)).toMatchObject({ model: "opus" });
      // Beside its manager, not wherever the user is looking.
      expect(state.created.at(-1)).toMatchObject({ workspace: "ws-home", layer: "layer-unasked", group: "g-unasked" });
      expect(text(await asManager("start_agent", { cwd: "/repos/api", prompt: "x", model: "opus; rm -rf /", wait_seconds: 0 })).isError).toBe(true);
    });

    it("raises a ping as an alert too", async () => {
      await asManager("ping_session", { session_id: "s1", reason: "accept the trust prompt" });
      expect(raised.pings.at(-1)).toMatchObject({ termId: "t1", reason: "accept the trust prompt" });
    });
  });
});

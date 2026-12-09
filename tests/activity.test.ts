import { execFileSync } from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp", isPackaged: false }, BrowserWindow: { getAllWindows: () => [] }, ipcMain: { on: vi.fn(), handle: vi.fn() }, Notification: { isSupported: () => false } }));
vi.mock("../src/main/pty.js", () => ({ createTerm: vi.fn(), fileTermInGroup: vi.fn() }));
vi.mock("../src/main/settings.js", () => ({ getSettings: () => ({ groups: [] }) }));
vi.mock("../src/main/db.js", () => ({ kvGet: () => undefined, kvSet: vi.fn() }));
vi.mock("../src/main/sessions.js", () => ({ termPlacement: () => ({}), listSessions: () => [] }));

const { activityTree, listActivity, markManager, onActivity, readActivityFile, recordActivity, recordParent, resetActivity } = await import("../src/main/activity.js");
const { freshGroupName, managerArgs } = await import("../src/main/managers.js");
const { agentCommand } = await import("../src/shared/agents.js");

beforeEach(() => resetActivity());

describe("recording what an agent does", () => {
  it("keeps an edit as a diff, and pairs the start of a call with its end", () => {
    const input = { file_path: "/home/sam/app/src/pty.ts", old_string: "a\nb", new_string: "a\nc" };
    const pre = recordActivity({ hook_event_name: "PreToolUse", session_id: "s1", tool_name: "Edit", tool_use_id: "t1", tool_input: input }, "7");
    expect(pre).toMatchObject({ kind: "tool", phase: "pre", category: "edit", title: "Edit src/pty.ts", file: input.file_path });
    expect(activityTree([{ termId: "7", title: "Fix", status: "working" }])[0].current).toBe("Edit src/pty.ts");
    const post = recordActivity({ hook_event_name: "PostToolUse", session_id: "s1", tool_name: "Edit", tool_use_id: "t1", tool_input: input, tool_response: { success: true } }, "7");
    expect(post?.diffs).toEqual([{ before: "a\nb", after: "a\nc" }]);
    const node = activityTree([{ termId: "7", title: "Fix", status: "working" }])[0];
    expect(node.current).toBeUndefined();
    expect(node.edits).toBe(1);
  });

  it("keeps a command with its output, and marks a failed one", () => {
    const run = recordActivity({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm test", description: "Run the tests" }, tool_response: { stdout: "1 failed", stderr: "", exitCode: 1 } }, "7");
    expect(run).toMatchObject({ category: "run", title: "Run the tests", failed: true });
    expect(run?.output).toBe("$ npm test\n1 failed");
  });

  it("caps a huge write so the view stays light", () => {
    const write = recordActivity({ hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: "/x/big.txt", content: "x".repeat(100_000) } }, "7");
    expect(write!.diffs![0].after.length).toBeLessThan(25_000);
  });

  it("tracks subagents from the Task call, and the todo list", () => {
    recordActivity({ hook_event_name: "PreToolUse", tool_name: "Task", tool_use_id: "task1", tool_input: { description: "Explore the hooks", subagent_type: "Explore" } }, "7");
    let node = activityTree([{ termId: "7", title: "Fix", status: "working" }])[0];
    expect(node.subagents).toMatchObject([{ id: "task1", description: "Explore the hooks", type: "Explore", running: true }]);
    recordActivity({ hook_event_name: "PostToolUse", tool_name: "Task", tool_use_id: "task1", tool_input: { description: "Explore the hooks" }, tool_response: { content: [{ type: "text", text: "Found 3 hooks" }] } }, "7");
    node = activityTree([{ termId: "7", title: "Fix", status: "working" }])[0];
    expect(node.subagents[0].running).toBe(false);
    const todo = recordActivity({ hook_event_name: "PostToolUse", tool_name: "TodoWrite", tool_input: { todos: [{ content: "Read", status: "completed" }, { content: "Fix", status: "in_progress" }] } }, "7");
    expect(todo?.todos).toEqual([{ content: "Read", status: "completed" }, { content: "Fix", status: "in_progress" }]);
  });

  it("names MCP calls, prompts and turn ends", () => {
    expect(recordActivity({ hook_event_name: "PreToolUse", tool_name: "mcp__deck__start_agent", tool_input: {} }, "7")?.title).toBe("deck: start agent");
    expect(recordActivity({ hook_event_name: "UserPromptSubmit", prompt: "fix the login" }, "7")?.kind).toBe("prompt");
    expect(recordActivity({ hook_event_name: "Stop" }, "7")?.kind).toBe("stop");
    expect(recordActivity({ hook_event_name: "Notification", message: "x", notification_type: "idle_prompt" }, "7")).toBeUndefined();
  });

  it("lists by tab, pushes fresh events in a batch, and ties workers to their manager", async () => {
    const seen: number[] = [];
    const off = onActivity((fresh) => seen.push(fresh.length));
    recordActivity({ hook_event_name: "UserPromptSubmit", prompt: "a" }, "1");
    recordActivity({ hook_event_name: "UserPromptSubmit", prompt: "b" }, "2");
    await new Promise((resolve) => setTimeout(resolve, 200));
    off();
    expect(seen).toEqual([2]);
    expect(listActivity("1").map((e) => e.title)).toEqual(["a"]);
    expect(listActivity(null)).toHaveLength(2);
    markManager("1");
    recordParent("2", "1");
    const tree = activityTree([{ termId: "1", title: "M", status: "idle" }, { termId: "2", title: "W", status: "working" }]);
    expect(tree).toMatchObject([{ termId: "1", manager: true }, { termId: "2", parent: "1", manager: false }]);
  });

  it("reads only files an agent touched", () => {
    expect(readActivityFile("/etc/passwd")).toEqual({ ok: false, error: "No agent touched that file" });
    recordActivity({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: __filename } }, "7");
    const read = readActivityFile(__filename);
    expect(read.ok && read.text).toContain("reads only files an agent touched");
  });
});

describe("manager sessions", () => {
  it("picks a group name not taken yet", () => {
    expect(freshGroupName("Manager 1", new Set())).toBe("Manager 1");
    expect(freshGroupName("Docs", new Set(["Docs", "Docs 2"]))).toBe("Docs 3");
  });

  it("gives the agent deck's tools at its own tab's address, read from the terminal when it runs", () => {
    const command = agentCommand({ agent: "claude", name: "Docs", extraArgs: managerArgs(), prompt: "hi" });
    expect(command.startsWith("claude --name 'Docs' --mcp-config ")).toBe(true);
    expect(command.endsWith("-- 'hi'")).toBe(true);
    expect(agentCommand({ agent: "codex", extraArgs: managerArgs() })).toBe("codex");
    if (process.platform === "win32") return;
    // What bash hands claude: the config must parse, with the tab and port filled in.
    const printed = execFileSync("bash", ["-c", command.replace(/^claude /, "printf '%s\\n' ")], { env: { ...process.env, DECK_PORT: "37801", DECK_TERM_ID: "42" }, encoding: "utf8" }).split("\n");
    const config = JSON.parse(printed[printed.indexOf("--mcp-config") + 1]);
    expect(config.mcpServers.deck).toEqual({ type: "http", url: "http://127.0.0.1:37801/api/mcp/term/42" });
    expect(printed[printed.indexOf("--allowedTools") + 1]).toBe("mcp__deck");
  });
});

describe("what reads as the user's own words", () => {
  it("shows a finished background task as a notice, not a prompt", () => {
    const event = recordActivity({ hook_event_name: "UserPromptSubmit", prompt: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Background command \"Wait for the workers\" completed (exit code 0)</summary>\n</task-notification>" }, "7");
    expect(event).toMatchObject({ kind: "notice", title: 'Background task finished: Background command "Wait for the workers" completed (exit code 0)' });
  });

  it("drops the wrapper around pasted text", () => {
    const event = recordActivity({ hook_event_name: "UserPromptSubmit", prompt: '<pasted_content id="27d2">\n# Unasked brief\n</pasted_content>\nbuild it' }, "7");
    expect(event?.title).toBe("# Unasked brief\nbuild it");
  });

  it("names skill and tool-search calls", () => {
    expect(recordActivity({ hook_event_name: "PreToolUse", tool_name: "Skill", tool_input: { skill: "deck-canvas" } }, "7")?.title).toBe("Use the deck-canvas skill");
    expect(recordActivity({ hook_event_name: "PreToolUse", tool_name: "ToolSearch", tool_input: { query: "select:Monitor" } }, "7")?.title).toBe("Load tools: select:Monitor");
  });
});

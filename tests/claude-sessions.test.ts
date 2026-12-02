import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentLaunch, claudeConversationExists } from "../src/main/claudeSessions.js";
import { agentCommand, commandSessionId } from "../src/shared/agents.js";

let home: string;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "deck-claude-")); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const save = (folder: string, id: string) => {
  fs.mkdirSync(path.join(home, ".claude", "projects", folder), { recursive: true });
  fs.writeFileSync(path.join(home, ".claude", "projects", folder, `${id}.jsonl`), "{}\n");
};

describe("claudeConversationExists", () => {
  it("finds a conversation in any project folder", () => {
    save("-mnt-e-repo", "abc");
    expect(claudeConversationExists("abc", home)).toBe(true);
    expect(claudeConversationExists("other", home)).toBe(false);
  });

  it("assumes it exists when the projects folder cannot be read", () => {
    expect(claudeConversationExists("abc", path.join(home, "missing"))).toBe(true);
  });
});

describe("agentLaunch", () => {
  it("starts a new Claude tab under an id deck chose", () => {
    const launch = agentLaunch("claude", undefined);
    expect(launch.sessionId).toBeUndefined();
    expect(launch.newSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(agentLaunch("claude", undefined).newSessionId).not.toBe(launch.newSessionId);
  });

  it("resumes a saved conversation and restarts an unsaved one under the same id", () => {
    expect(agentLaunch("claude", "abc", () => true)).toEqual({ sessionId: "abc" });
    expect(agentLaunch("claude", "abc", () => false)).toEqual({ newSessionId: "abc" });
  });

  it("leaves Codex as it was", () => {
    expect(agentLaunch("codex", undefined)).toEqual({ sessionId: undefined });
    expect(agentLaunch("codex", "codex:abc", () => false)).toEqual({ sessionId: "codex:abc" });
  });
});

describe("a tab's conversation, read back from its command", () => {
  it("round-trips through the command deck runs, prompt or not", () => {
    const id = "6c5976bb-939f-42b1-9404-71a39d8819a0";
    expect(agentCommand({ agent: "claude", newSessionId: id })).toBe(`claude --session-id '${id}'`);
    expect(commandSessionId(agentCommand({ agent: "claude", newSessionId: id, prompt: "fix --resume 'x'" }))).toBe(id);
    expect(commandSessionId(agentCommand({ agent: "claude", sessionId: id }))).toBe(id);
    expect(commandSessionId("claude --resume=abc")).toBe("abc");
  });

  it("names nothing for a plain shell or a Codex command", () => {
    expect(commandSessionId(undefined)).toBeUndefined();
    expect(commandSessionId("claude")).toBeUndefined();
    expect(agentCommand({ agent: "codex", newSessionId: "abc" })).toBe("codex");
  });
});

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => new Map<string, string>());
vi.mock("../src/main/db.js", () => ({
  kvGet: (key: string) => (kv.has(key) ? JSON.parse(kv.get(key)!) : undefined),
  kvSet: (key: string, value: unknown) => kv.set(key, JSON.stringify(value)),
}));
vi.mock("../src/main/pty.js", () => ({ createTerm: async () => ({ id: "m1" }), fileTermInGroup: async () => ({}) }));
vi.mock("../src/main/settings.js", async () => {
  const { defaultSettings } = await import("../src/shared/settings.js");
  return { getSettings: () => ({ ...defaultSettings, groups: [{ id: "g1", name: "Unasked", layer: "main" }] }) };
});
vi.mock("../src/main/sessions.js", () => ({
  termPlacement: (id: string) => (id === "old" ? { group: "g1" } : {}),
  listSessions: () => [{ term_id: "hand", session_id: "sess-hand", name: "by-hand", status: "idle" }],
}));

describe("managers across a window restart", () => {
  it("restores the roles of tabs that still run, and drops the rest", async () => {
    let mod = await import("../src/main/managers.js");
    let activity = await import("../src/main/activity.js");
    await mod.startManager({ name: "Website" });
    mod.linkWorker("w1", "m1");
    mod.linkWorker("w-gone", "m1");

    // The window restarts: module state is gone, the kv store is not.
    vi.resetModules();
    mod = await import("../src/main/managers.js");
    activity = await import("../src/main/activity.js");
    expect(activity.isManager("m1")).toBe(false);
    mod.restoreManagers(["m1", "w1"]);
    expect(activity.isManager("m1")).toBe(true);
    expect(mod.managerGroup("m1")).toBe("Website");
    expect(activity.parentOf("w1")).toBe("m1");
    expect(JSON.parse(kv.get("managers")!).parents).toEqual({ w1: "m1" });
  });

  it("adopts a tab that calls deck at its own address, named after its group", async () => {
    vi.resetModules();
    const mod = await import("../src/main/managers.js");
    const activity = await import("../src/main/activity.js");
    mod.adoptManager("old");
    mod.adoptManager("hand");
    expect(activity.isManager("old")).toBe(true);
    expect(mod.managerGroup("old")).toBe("Unasked");
    expect(mod.managerGroup("hand")).toBe("by-hand");
  });

  it("brings a manager back when deck resumes its conversation after a full restart", async () => {
    vi.resetModules();
    const mod = await import("../src/main/managers.js");
    const activity = await import("../src/main/activity.js");
    // Adopted above, so its conversation was remembered with its group.
    expect(mod.resumedManagerGroup("sess-hand")).toBe("by-hand");
    mod.claimManagerTab("new-tab", "by-hand");
    expect(activity.isManager("new-tab")).toBe(true);
    expect(mod.managerGroup("new-tab")).toBe("by-hand");

    // A manager from before deck kept this: known by its transcript.
    const dir = mkdtempSync(path.join(tmpdir(), "deck-mgr-"));
    const manager = path.join(dir, "m.jsonl"), plain = path.join(dir, "p.jsonl");
    writeFileSync(manager, JSON.stringify({ message: { content: [{ type: "tool_use", name: "mcp__deck__start_agent" }] } }) + "\n");
    writeFileSync(plain, JSON.stringify({ message: { content: [{ type: "text", text: 'talks about "name":"mcp__deck__start_agent"' }] } }) + "\n");
    expect(mod.resumedManagerGroup("old-session", () => manager)).toBe("");
    expect(mod.resumedManagerGroup("plain-session", () => plain)).toBeUndefined();
    expect(mod.resumedManagerGroup("unknown")).toBeUndefined();
  });
});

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
  listSessions: () => [{ term_id: "hand", name: "by-hand", status: "idle" }],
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
});

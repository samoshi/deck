import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RememberedTab } from "../src/shared/settings.js";
import { exitedTab, restoredTabs } from "../src/renderer/src/lib/restore.js";

const state = vi.hoisted(() => ({ stored: new Map<string, unknown>() }));
vi.mock("../src/main/db.js", () => ({
  kvGet: (key: string) => state.stored.get(key),
  kvSet: (key: string, value: unknown) => state.stored.set(key, value),
}));
const { rememberTabs, rememberedTabs } = await import("../src/main/sessions.js");
const tab = (id: string): RememberedTab => ({ id, title: id, layer: "main" });

beforeEach(() => state.stored.clear());

describe("tab recovery across shutdown", () => {
  it("retains the session, folder, name and placement after the terminal exits", () => {
    const running = {
      termId: "t1", title: "codex", customTitle: "Fix recovery", cwd: "/repo",
      agent: "codex" as const, sessionId: "codex:session", layerId: "work", groupId: "split", busy: true,
    };
    const paused = exitedTab(running);
    expect(paused).toEqual({ ...running, paused: true, busy: false });
    expect(running.busy).toBe(true);
    rememberTabs("work", [{
      id: paused.termId, title: paused.title, customTitle: paused.customTitle, cwd: paused.cwd,
      agent: paused.agent, sessionId: paused.sessionId, layer: paused.layerId!, group: paused.groupId,
    }]);
    const { busy, ...recoverable } = paused;
    expect(restoredTabs([], rememberedTabs().work)).toEqual([recoverable]);
  });

  it("does not let an empty panel overwrite the main window's recovery tabs", () => {
    rememberTabs("work", [tab("main")]);
    rememberTabs("work", [], "panel");
    expect(rememberedTabs().work.map((item) => item.id)).toEqual(["main"]);
  });

  it("saves and closes tabs independently in each window and workspace", () => {
    rememberTabs("work", [tab("main")]);
    rememberTabs("work", [tab("panel")], "panel");
    rememberTabs("personal", [tab("other")]);
    rememberTabs("work", []);
    expect(rememberedTabs().work).toEqual([{ ...tab("panel"), windowSet: "panel" }]);
    expect(rememberedTabs().personal).toEqual([{ ...tab("other"), windowSet: "main" }]);
  });

  it("treats saved tabs from before window sets as main window tabs", () => {
    state.stored.set("remembered_tabs", { work: [tab("legacy")] });
    rememberTabs("work", [tab("panel")], "panel");
    expect(rememberedTabs().work.map((item) => item.id)).toEqual(["legacy", "panel"]);
    rememberTabs("work", [tab("replacement")]);
    expect(rememberedTabs().work.map((item) => item.id)).toEqual(["panel", "replacement"]);
  });
});

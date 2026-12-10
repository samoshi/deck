import { describe, expect, it } from "vitest";
import type { ActivityNode } from "../src/shared/activity.js";
import { LOOSE, teamOf } from "../src/renderer/src/lib/teams.js";

const node = (termId: string, extra: Partial<ActivityNode> = {}): ActivityNode => ({ termId, title: termId, status: "idle", manager: false, subagents: [], edits: 0, lastAt: 0, ...extra });

describe("canvas teams", () => {
  const nodes = [
    node("unasked", { manager: true }), node("builder", { parent: "unasked" }),
    node("website", { manager: true }), node("restarted-worker"), node("plain"),
  ];
  const groups: Record<string, string> = { unasked: "g-unasked", "restarted-worker": "g-unasked", website: "g-site", plain: "g-mine" };
  const team = (id?: string) => teamOf(id, nodes, (t) => groups[t]);

  it("puts each manager, its workers and its group in one team", () => {
    expect(team("unasked")).toBe("unasked");
    expect(team("builder")).toBe("unasked");
    // After a full restart the start link is gone; the group still says whose it is.
    expect(team("restarted-worker")).toBe("unasked");
    expect(team("website")).toBe("website");
  });

  it("keeps tabs without a manager together", () => {
    expect(team("plain")).toBe(LOOSE);
    expect(team("unknown")).toBe(LOOSE);
    expect(team(undefined)).toBe(LOOSE);
  });
});
